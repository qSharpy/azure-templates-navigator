package engine

// Which Azure DevOps organization runs the pipelines of a GitHub repository?
// The remote doesn't say. In order:
//
//  1. the connection the user made (AzureConnect: a pasted link, or an
//     organization picked from a list);
//  2. repositories.azureDevOpsOrganization (settings, or the committed file);
//  3. the Azure Repos repositories of the same check;
//  4. a search of every organization the signed-in user belongs to, for
//     pipelines that read the repository. The answer is remembered.
//
// Connections are kept in {cacheDir}/azure-connections.json, so both IDEs and
// the CLI share them and nothing has to be written in the repository.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/qSharpy/azure-templates-navigator/server/internal/azure"
	"github.com/qSharpy/azure-templates-navigator/server/internal/repos"
)

const connectionsFile = "azure-connections.json"

// connectionTTL is how long the projects found for a repository are trusted
// before every project is searched again.
const connectionTTL = 24 * time.Hour

// azConnection is what is remembered for a GitHub repository.
type azConnection struct {
	Organization string    `json:"organization"`
	Projects     []string  `json:"projects,omitempty"` // that have its pipelines
	Chosen       bool      `json:"chosen,omitempty"`   // by the user, not found by a search
	At           time.Time `json:"at"`
}

func (c azConnection) fresh() bool {
	return c.Organization != "" && len(c.Projects) > 0 && time.Since(c.At) < connectionTTL
}

var connectionsMu sync.Mutex // the file, within this process

func (e *Engine) connectionsPath() string {
	return filepath.Join(e.Repos.Config().CacheDir, connectionsFile)
}

// readConnections: a missing or damaged file is empty.
func (e *Engine) readConnections() map[string]azConnection {
	out := map[string]azConnection{}
	if b, err := os.ReadFile(e.connectionsPath()); err == nil {
		if json.Unmarshal(b, &out) != nil || out == nil {
			out = map[string]azConnection{}
		}
	}
	return out
}

func (e *Engine) connection(github string) azConnection {
	connectionsMu.Lock()
	defer connectionsMu.Unlock()
	return e.readConnections()[strings.ToLower(github)]
}

// saveConnection remembers c (or forgets, when it names no organization).
// Failing only costs another search, so it is logged.
func (e *Engine) saveConnection(github string, c azConnection) {
	connectionsMu.Lock()
	defer connectionsMu.Unlock()
	all := e.readConnections()
	if c.Organization == "" {
		delete(all, strings.ToLower(github))
	} else {
		all[strings.ToLower(github)] = c
	}
	b, _ := json.MarshalIndent(all, "", "  ")
	path := e.connectionsPath()
	err := os.MkdirAll(filepath.Dir(path), 0o755)
	if err == nil {
		tmp := fmt.Sprintf("%s.%d", path, os.Getpid())
		if err = os.WriteFile(tmp, append(b, '\n'), 0o600); err == nil {
			err = os.Rename(tmp, path)
		}
	}
	if err != nil {
		e.Log(fmt.Sprintf("[azure] can't remember the organization of %s: %v", github, err))
	}
}

// AzureCandidate is an organization that may run a repository's pipelines.
type AzureCandidate struct {
	Organization string `json:"organization"`
	// Pipelines that read the repository there (names, at most a few).
	Pipelines []string `json:"pipelines"`
}

// AzureNeedsOrganization: atn couldn't work out the organization on its own.
// The client asks for a link to the pipeline, or to pick a candidate, and
// calls AzureConnect.
type AzureNeedsOrganization struct {
	Repo       string // GitHub "owner/repo"
	Reason     string
	Candidates []AzureCandidate
}

func (e *AzureNeedsOrganization) Error() string {
	return e.Reason + ". Set 'repositories.azureDevOpsOrganization' in the settings or in " + ProjectConfigFile
}

// githubOrganizations sets the organization of each GitHub repository with
// checked pipelines, and the plan's. Pipelines of a repository in another
// organization are skipped: a check talks to one.
func (e *Engine) githubOrganizations(ctx context.Context, plan *AzurePlan, s Settings, ghPipes []*azPipe, skip map[*azPipe]string) error {
	paths := map[*azRepo][]string{}
	var rps []*azRepo
	for _, pp := range ghPipes {
		if paths[pp.repo] == nil {
			rps = append(rps, pp.repo)
		}
		rel, _ := filepath.Rel(pp.repo.top, pp.path)
		paths[pp.repo] = append(paths[pp.repo], filepath.ToSlash(rel))
	}
	sort.Slice(rps, func(i, j int) bool { return rps[i].top < rps[j].top })
	inferred := plan.org
	if inferred == "" {
		inferred = azureReposOrg(plan.repos)
	}
	for _, rp := range rps {
		conn := e.connection(rp.github)
		org := s.Repositories.AzureDevOpsOrganization
		switch {
		case conn.Chosen:
			org = conn.Organization
		case org != "":
		case inferred != "":
			org = inferred
		case conn.fresh():
			org = conn.Organization
		default:
			var err error
			if org, err = e.discoverOrganization(ctx, s, rp, paths[rp]); err != nil {
				return err
			}
		}
		if plan.org == "" {
			plan.org = org
		}
		if !strings.EqualFold(plan.org, org) {
			for _, pp := range ghPipes {
				if pp.repo == rp {
					skip[pp] = "in another organization (" + org + ")"
				}
			}
		}
	}
	return nil
}

// discoverOrganization searches the organizations the user belongs to for
// pipelines that read a GitHub repository. One that has pipelines for the
// checked files (paths) wins over one that only has others.
func (e *Engine) discoverOrganization(ctx context.Context, s Settings, rp *azRepo, paths []string) (string, error) {
	log := func(m string) { e.Log("[azure] " + m) }
	need := &AzureNeedsOrganization{Repo: rp.github, Candidates: []AzureCandidate{}}
	tokens := e.azureTokens(s)
	orgs, err := azure.Organizations(ctx, tokens, log)
	if err != nil {
		var sign *azure.SignInError
		if errors.As(err, &sign) {
			return "", err
		}
		log("can't list your organizations: " + err.Error())
		need.Reason = fmt.Sprintf("%s is on GitHub, and your Azure DevOps organizations couldn't be listed to find its pipelines (%v)", rp.github, err)
		return "", need
	}
	if len(orgs) == 0 {
		need.Reason = fmt.Sprintf("%s is on GitHub, and the account you are signed in with belongs to no Azure DevOps organization", rp.github)
		return "", need
	}
	log(fmt.Sprintf("looking for pipelines of %s in %s", rp.github, strings.Join(orgs, ", ")))
	type found struct {
		org     string
		defs    []azure.Definition
		matches bool
	}
	var all []found
	incomplete := false
	for _, org := range orgs {
		c := azure.NewClient(org, tokens)
		c.Log = log
		defs, complete, err := e.searchDefinitions(ctx, c, nil, rp.github)
		if err != nil || !complete {
			incomplete = true
		}
		if err != nil {
			log(fmt.Sprintf("%s: %v", org, err))
			continue
		}
		if len(defs) > 0 {
			f := found{org: org, defs: defs}
			for _, p := range paths {
				f.matches = f.matches || len(azure.MatchDefinitions(defs, p)) > 0
			}
			all = append(all, f)
		}
	}
	best := all
	var matching []found
	for _, f := range all {
		if f.matches {
			matching = append(matching, f)
		}
	}
	if len(matching) > 0 {
		best = matching
	}
	switch {
	// an organization that couldn't be searched may hold the right pipeline:
	// only one with the checked files settles it then
	case len(best) == 1 && (best[0].matches || !incomplete):
		f := best[0]
		rp.defs = f.defs
		e.saveConnection(rp.github, azConnection{Organization: f.org, Projects: projectsOf(f.defs), At: time.Now()})
		return f.org, nil
	case len(best) == 0:
		need.Reason = fmt.Sprintf("No pipeline that reads GitHub repository %s was found in the Azure DevOps organizations you belong to (%s)", rp.github, strings.Join(orgs, ", "))
		if incomplete {
			need.Reason += "; some projects couldn't be searched"
		}
		for _, org := range orgs {
			need.Candidates = append(need.Candidates, AzureCandidate{Organization: org, Pipelines: []string{}})
		}
	default:
		names := []string{}
		for _, f := range best {
			c := AzureCandidate{Organization: f.org, Pipelines: []string{}}
			for i, d := range f.defs {
				if i == 5 {
					break
				}
				c.Pipelines = append(c.Pipelines, d.Name)
			}
			need.Candidates = append(need.Candidates, c)
			names = append(names, f.org)
		}
		need.Reason = fmt.Sprintf("More than one Azure DevOps organization may have the pipelines of GitHub repository %s: %s", rp.github, strings.Join(names, ", "))
	}
	return "", need
}

func projectsOf(defs []azure.Definition) []string {
	seen := map[string]bool{}
	var out []string
	for _, d := range defs {
		if !seen[d.Project] {
			seen[d.Project] = true
			out = append(out, d.Project)
		}
	}
	sort.Strings(out)
	return out
}

// maxProjectsSearched bounds the search for a GitHub repository's pipelines
// in one organization; searchWorkers of them are asked at a time.
const (
	maxProjectsSearched = 1000
	searchWorkers       = 8
)

// searchDefinitions finds the pipelines that read a GitHub repository in the
// given projects, or in every project of the organization. A project that
// can't be read is logged and makes the search incomplete; the error is for
// when nothing could be searched.
func (e *Engine) searchDefinitions(ctx context.Context, c *azure.Client, projects []string, github string) (defs []azure.Definition, complete bool, err error) {
	complete = true
	if len(projects) == 0 {
		if projects, err = c.Projects(ctx); err != nil {
			return nil, false, err
		}
		if len(projects) > maxProjectsSearched {
			projects, complete = projects[:maxProjectsSearched], false
		}
	}
	var mu sync.Mutex
	var wg sync.WaitGroup
	var firstErr error
	failed := 0
	next := make(chan string)
	for i := 0; i < searchWorkers && i < len(projects); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for p := range next {
				ds, err := c.DefinitionsFor(ctx, p, azure.RepoTypeGitHub, github)
				mu.Lock()
				if err != nil {
					failed++
					if firstErr == nil {
						firstErr = err
					}
				}
				defs = append(defs, ds...)
				mu.Unlock()
				if err != nil {
					e.Log(fmt.Sprintf("[azure] definitions of %s in %s/%s: %v", github, c.Org, p, err))
				}
			}
		}()
	}
	for _, p := range projects {
		next <- p
	}
	close(next)
	wg.Wait()
	if failed > 0 {
		complete = false
		if failed == len(projects) {
			return nil, false, firstErr
		}
	}
	// lowest id first across projects too
	sort.Slice(defs, func(i, j int) bool { return defs[i].ID < defs[j].ID })
	return defs, complete, nil
}

// githubDefinitions finds the definitions of the GitHub repositories the
// checked pipelines live in: in the project set in the settings, else where
// they were found last time, else in every project of the organization. It
// also sets each repository's push target: its origin, with the user's own
// git credentials.
func (e *Engine) githubDefinitions(ctx context.Context, plan *AzurePlan, s Settings, userID string, ghPipes []*azPipe, skip map[*azPipe]string, defsByRepo map[*azRepo][]azure.Definition) error {
	for _, rp := range plan.repos {
		if rp.github != "" {
			rp.remoteURL = redactURL(repos.OriginURL(rp.top))
			rp.origin = "origin"
			rp.ref = azure.RefName(userID, rp.branch)
		}
	}
	done := map[*azRepo]bool{}
	for _, pp := range ghPipes {
		rp := pp.repo
		if skip[pp] != "" || done[rp] {
			continue
		}
		done[rp] = true
		if rp.defs != nil { // the search for the organization found them
			defsByRepo[rp] = rp.defs
			continue
		}
		conn := e.connection(rp.github)
		if !strings.EqualFold(conn.Organization, plan.org) {
			conn = azConnection{}
		}
		if p := s.Repositories.AzureDevOpsProject; p != "" && !conn.Chosen {
			defs, _, err := e.searchDefinitions(ctx, plan.client, []string{p}, rp.github)
			if err != nil {
				return explainAzureError(err, plan.client, ctx)
			}
			defsByRepo[rp] = defs
			continue
		}
		if conn.fresh() {
			defs, _, err := e.searchDefinitions(ctx, plan.client, conn.Projects, rp.github)
			if err == nil && matchesAny(defs, ghPipes, rp) {
				defsByRepo[rp] = defs
				continue
			}
		}
		defs, complete, err := e.searchDefinitions(ctx, plan.client, nil, rp.github)
		if err != nil {
			return explainAzureError(err, plan.client, ctx)
		}
		defsByRepo[rp] = defs
		if len(defs) > 0 && complete {
			e.saveConnection(rp.github, azConnection{Organization: plan.org, Projects: projectsOf(defs), Chosen: conn.Chosen, At: time.Now()})
		}
	}
	return nil
}

func matchesAny(defs []azure.Definition, ghPipes []*azPipe, rp *azRepo) bool {
	for _, pp := range ghPipes {
		if pp.repo != rp {
			continue
		}
		rel, _ := filepath.Rel(rp.top, pp.path)
		if len(azure.MatchDefinitions(defs, filepath.ToSlash(rel))) > 0 {
			return true
		}
	}
	return false
}

// AzureConnection is the outcome of AzureConnect.
type AzureConnection struct {
	Repo         string   `json:"repo"`
	Organization string   `json:"organization"`
	Project      string   `json:"project"`
	Pipelines    []string `json:"pipelines"` // that read the repository
}

// AzureConnect remembers which organization runs the pipelines of a GitHub
// repository ("" = the workspace's), from what the user gave: a link to a
// pipeline, a run, a project or the organization, or the organization's name.
// It is checked first. An empty link forgets the connection, so the next check
// searches again.
func (e *Engine) AzureConnect(ctx context.Context, repo, link string) (AzureConnection, error) {
	out := AzureConnection{Repo: repo, Pipelines: []string{}}
	if e.isRestricted() {
		return out, errRestricted
	}
	if out.Repo == "" {
		for _, root := range e.Roots() {
			rm, ok := repos.ParseRemote(repos.OriginURL(e.repoRoot(root)))
			if out.Repo = githubRepo(rm, ok); out.Repo != "" {
				break
			}
		}
	}
	if out.Repo == "" {
		return out, errors.New("this is only needed for repositories on GitHub. For Azure Repos, the git remote already names the organization")
	}
	if strings.TrimSpace(link) == "" {
		e.saveConnection(out.Repo, azConnection{})
		return out, nil
	}
	l, ok := azure.ParseLink(link)
	if !ok {
		return out, errors.New("that isn't an Azure DevOps address. Open the pipeline in your browser and copy its address, like https://dev.azure.com/my-org/my-project/_build?definitionId=12")
	}
	c := azure.NewClient(l.Organization, e.azureTokens(e.Settings()))
	c.Log = func(m string) { e.Log("[azure] " + m) }
	out.Organization = l.Organization
	if l.Project != "" && (l.Definition != 0 || l.Build != 0) {
		d, err := c.PipelineOf(ctx, l)
		if err != nil {
			return out, connectError(ctx, err, c, "that pipeline")
		}
		if !strings.EqualFold(d.RepoType, azure.RepoTypeGitHub) {
			return out, fmt.Errorf("pipeline '%s' doesn't read its YAML from GitHub, so it isn't one of %s", d.Name, out.Repo)
		}
		if !strings.EqualFold(d.RepoID, out.Repo) {
			return out, fmt.Errorf("pipeline '%s' reads its YAML from GitHub repository %s, but this folder is a clone of %s (a fork, or renamed since?)", d.Name, d.RepoID, out.Repo)
		}
		out.Project, out.Pipelines = l.Project, []string{d.Name}
		e.saveConnection(out.Repo, azConnection{Organization: l.Organization, Projects: []string{l.Project}, Chosen: true, At: time.Now()})
		return out, nil
	}
	var projects []string
	if l.Project != "" {
		projects = []string{l.Project}
	}
	defs, _, err := e.searchDefinitions(ctx, c, projects, out.Repo)
	if err != nil {
		return out, connectError(ctx, err, c, strings.TrimSuffix(l.Organization+"/"+l.Project, "/"))
	}
	if len(defs) == 0 {
		return out, fmt.Errorf("no YAML pipeline in %s reads GitHub repository %s, or you can't see it", strings.TrimSuffix(l.Organization+"/"+l.Project, "/"), out.Repo)
	}
	found := projectsOf(defs)
	out.Project = strings.Join(found, ", ")
	for _, d := range defs {
		out.Pipelines = append(out.Pipelines, d.Name)
	}
	e.saveConnection(out.Repo, azConnection{Organization: l.Organization, Projects: found, Chosen: true, At: time.Now()})
	return out, nil
}

func connectError(ctx context.Context, err error, c *azure.Client, what string) error {
	var he *azure.HTTPError
	if errors.As(err, &he) && he.Status == 404 {
		return fmt.Errorf("Azure DevOps can't find %s, or your account can't see it", what)
	}
	return explainAzureError(err, c, ctx)
}
