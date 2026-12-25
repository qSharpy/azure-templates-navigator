package azure

import (
	"bytes"
	"context"
	"encoding/json"
	"net/url"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Finding the organization of a pipeline whose YAML is on GitHub: a GitHub
// remote doesn't name it, so atn lists the ones the signed-in user belongs
// to, or reads it from a link to the pipeline.

// AccountsURL is the service that knows which organizations a user belongs
// to. $ATN_AZURE_URL replaces it too (tests).
func AccountsURL() string {
	if os.Getenv("ATN_AZURE_URL") != "" {
		return BaseURL()
	}
	return "https://app.vssps.visualstudio.com"
}

// TenantLister is a TokenSource that knows the Entra tenants its user can
// get tokens for, besides the default one.
type TenantLister interface {
	Tenants(ctx context.Context) []string
}

// Tenants are those of the source that would answer: none for a fixed token.
func (c Chain) Tenants(ctx context.Context) []string {
	for _, s := range c {
		if env, ok := s.(EnvToken); ok {
			if _, err := env.Token(ctx, ""); err == nil {
				return nil
			}
		}
		if l, ok := s.(TenantLister); ok {
			return l.Tenants(ctx)
		}
	}
	return nil
}

// Tenants lists the tenants of `az account list` other than the default
// account's (whose token is asked for without naming a tenant).
func (a *AzCLI) Tenants(ctx context.Context) []string {
	path := a.Path
	if path == "" {
		path = "az"
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "account", "list", "--all", "-o", "json")
	var out bytes.Buffer
	cmd.Stdout = &out
	if cmd.Run() != nil {
		return nil
	}
	return tenantsOf(out.Bytes())
}

func tenantsOf(accountList []byte) []string {
	var accounts []struct {
		TenantID  string `json:"tenantId"`
		IsDefault bool   `json:"isDefault"`
	}
	if json.Unmarshal(accountList, &accounts) != nil {
		return nil
	}
	seen := map[string]bool{}
	for _, a := range accounts {
		if a.IsDefault {
			seen[a.TenantID] = true
		}
	}
	var ids []string
	for _, a := range accounts {
		if a.TenantID != "" && !seen[a.TenantID] {
			seen[a.TenantID] = true
			ids = append(ids, a.TenantID)
		}
	}
	return ids
}

// maxTenants bounds the tenants asked for organizations.
const maxTenants = 10

// Organizations lists the organizations the signed-in user belongs to, in
// every tenant the token source knows. The error is the default tenant's,
// and only returned when no tenant answered.
func Organizations(ctx context.Context, tokens TokenSource, log func(string)) ([]string, error) {
	orgs, err := organizationsIn(ctx, tokens, "", log)
	answered := err == nil
	if l, ok := tokens.(TenantLister); ok {
		tenants := l.Tenants(ctx)
		if len(tenants) > maxTenants {
			tenants = tenants[:maxTenants]
		}
		for _, t := range tenants {
			more, e := organizationsIn(ctx, tokens, t, log)
			if e != nil {
				if log != nil {
					log("organizations of tenant " + t + ": " + e.Error())
				}
				continue
			}
			answered = true
			orgs = append(orgs, more...)
		}
	}
	if !answered {
		return nil, err
	}
	seen := map[string]bool{}
	out := []string{}
	for _, o := range orgs {
		if k := strings.ToLower(o); o != "" && !seen[k] {
			seen[k] = true
			out = append(out, o)
		}
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i]) < strings.ToLower(out[j]) })
	return out, nil
}

func organizationsIn(ctx context.Context, tokens TokenSource, tenant string, log func(string)) ([]string, error) {
	c := NewClient("", tokens)
	c.Base, c.tenant, c.Log = AccountsURL(), &tenant, log
	var me struct {
		ID          string `json:"id"`
		PublicAlias string `json:"publicAlias"`
	}
	if err := c.do(ctx, "GET", "_apis/profile/profiles/me", nil, nil, &me, nil); err != nil {
		return nil, err
	}
	id := me.PublicAlias
	if id == "" {
		id = me.ID
	}
	var resp struct {
		Value []struct {
			Name string `json:"accountName"`
		} `json:"value"`
	}
	if err := c.do(ctx, "GET", "_apis/accounts", url.Values{"memberId": {id}}, nil, &resp, nil); err != nil {
		return nil, err
	}
	var out []string
	for _, a := range resp.Value {
		out = append(out, a.Name)
	}
	return out, nil
}

// Link is what a link to Azure DevOps names.
type Link struct {
	Organization string
	Project      string // "" when the link stops at the organization
	Definition   int    // pipeline id, 0 when it names none
	Build        int    // run id, 0 when it names none
}

// ParseLink reads the address of an Azure DevOps page: a pipeline
// (…/_build?definitionId=12), a run (…/_build/results?buildId=345), a project
// or an organization, on dev.azure.com or {org}.visualstudio.com. A bare name
// is an organization.
func ParseLink(raw string) (Link, bool) {
	raw = strings.Trim(strings.TrimSpace(raw), "<>\"'")
	if raw == "" || strings.ContainsAny(raw, " \t\n") {
		return Link{}, false
	}
	if !strings.ContainsAny(raw, "/.:?") {
		return Link{Organization: raw}, true
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return Link{}, false
	}
	var parts []string
	for _, p := range strings.Split(u.Path, "/") {
		if p != "" {
			parts = append(parts, p)
		}
	}
	var l Link
	host := strings.ToLower(u.Hostname())
	switch {
	case host == "dev.azure.com":
		if len(parts) == 0 {
			return Link{}, false
		}
		l.Organization, parts = parts[0], parts[1:]
	case strings.HasSuffix(host, ".visualstudio.com"):
		l.Organization = strings.TrimSuffix(host, ".visualstudio.com")
		if strings.Contains(l.Organization, ".") {
			return Link{}, false // a service (app.vssps.…), not an organization
		}
		if len(parts) > 0 && strings.EqualFold(parts[0], "DefaultCollection") {
			parts = parts[1:]
		}
	default:
		return Link{}, false
	}
	if len(parts) > 0 && !strings.HasPrefix(parts[0], "_") {
		l.Project = parts[0]
	}
	q := u.Query()
	for k, v := range q {
		n, err := strconv.Atoi(v[0])
		if err != nil {
			continue
		}
		switch strings.ToLower(k) {
		case "definitionid", "pipelineid":
			l.Definition = n
		case "buildid":
			l.Build = n
		}
	}
	return l, true
}

// PipelineOf looks up the pipeline a link names, directly or through a run.
func (c *Client) PipelineOf(ctx context.Context, l Link) (Definition, error) {
	id := l.Definition
	if id == 0 && l.Build != 0 {
		var b struct {
			Definition struct {
				ID int `json:"id"`
			} `json:"definition"`
		}
		if err := c.do(ctx, "GET", url.PathEscape(l.Project)+"/_apis/build/builds/"+strconv.Itoa(l.Build), nil, nil, &b, nil); err != nil {
			return Definition{}, err
		}
		id = b.Definition.ID
	}
	var d rawDefinition
	err := c.do(ctx, "GET", url.PathEscape(l.Project)+"/_apis/build/definitions/"+strconv.Itoa(id), nil, nil, &d, nil)
	return d.definition(l.Project), err
}
