package engine

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/qSharpy/azure-templates-navigator/server/internal/azure"
	"github.com/qSharpy/azure-templates-navigator/server/internal/azure/azuretest"
)

func (w *ghWorkspace) editRoot(t *testing.T) {
	t.Helper()
	write(t, w.repo, "ci/azure-pipelines.yml", ghRoot+"# edit\n")
	w.e.FileChanged(filepath.Join(w.repo, "ci/azure-pipelines.yml"))
}

func (w *ghWorkspace) called(suffix string) int {
	n := 0
	for _, c := range w.fake.Calls() {
		if strings.HasSuffix(c.Path, suffix) {
			n++
		}
	}
	return n
}

// Nothing is configured: the organization is found among the user's, one of
// which can't be read, and remembered, so the next plan doesn't search.
func TestAzureGitHubFindsOrganization(t *testing.T) {
	w := newGHWorkspace(t, "", "")
	w.fake.Accounts = []string{"closed-org", "fabrikam"}
	w.editRoot(t)
	plan := w.plan(t)
	if plan.Organization != "fabrikam" || plan.Project != "Payments" || plan.Checkable() != 1 || plan.Pipelines[0].Definition.ID != 7 {
		t.Fatalf("plan: %+v", plan)
	}
	lists, projects := w.called("/_apis/accounts"), w.called("/_apis/projects")
	if again := w.plan(t); again.ID != plan.ID {
		t.Errorf("the second plan differs: %+v", again)
	}
	if w.called("/_apis/accounts") != lists || w.called("/_apis/projects") != projects {
		t.Error("the second plan searched again")
	}
	// a pipeline moved to another project is still found
	w.fake.Defs[len(w.fake.Defs)-1].Project = "Billing"
	if plan := w.plan(t); plan.Project != "Billing" || plan.Checkable() != 1 {
		t.Errorf("after the move: %+v", plan)
	}
}

// No organization has the pipeline: the plan says which were searched, and a
// pasted link settles it, over a wrong setting too.
func TestAzureGitHubConnect(t *testing.T) {
	w := newGHWorkspace(t, "", "")
	w.fake.Accounts = []string{"other-org"}
	w.editRoot(t)
	ctx := context.Background()
	_, err := w.e.AzurePlan(ctx, AzureOptions{Since: "HEAD"})
	var need *AzureNeedsOrganization
	if !errors.As(err, &need) || need.Repo != "contoso/payments-api" || len(need.Candidates) != 1 || need.Candidates[0].Organization != "other-org" {
		t.Fatalf("err: %#v", err)
	}

	w.fake.Defs = append(w.fake.Defs, azuretest.Def{ID: 8, Name: "upstream-ci", Project: "Payments", YAMLFilename: "a.yml", RepoID: "upstream/payments-api", RepoType: "GitHub"})
	for link, want := range map[string]string{
		"https://example.com/x": "isn't an Azure DevOps address",
		"https://dev.azure.com/fabrikam/Payments/_build?definitionId=99": "can't find that pipeline",
		"https://dev.azure.com/fabrikam/personal/_build?definitionId=2":  "doesn't read its YAML from GitHub",
		"https://dev.azure.com/fabrikam/Payments/_build?definitionId=8":  "upstream/payments-api",
		"https://dev.azure.com/fabrikam/personal":                        "no YAML pipeline in fabrikam/personal",
	} {
		if _, err := w.e.AzureConnect(ctx, "", link); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", link, err)
		}
	}
	for _, link := range []string{
		"https://dev.azure.com/fabrikam/Payments/_build?definitionId=7",
		"https://fabrikam.visualstudio.com/Payments/_build/results?buildId=700&view=results",
		"https://dev.azure.com/fabrikam/Payments",
		"fabrikam",
	} {
		if _, err := w.e.AzureConnect(ctx, need.Repo, ""); err != nil { // forget
			t.Fatal(err)
		}
		c, err := w.e.AzureConnect(ctx, need.Repo, link)
		if err != nil || c.Organization != "fabrikam" || c.Project != "Payments" || len(c.Pipelines) != 1 || c.Pipelines[0] != "payments-api-ci" {
			t.Errorf("%s: %+v %v", link, c, err)
		}
		s := w.e.Settings()
		s.Repositories.AzureDevOpsOrganization = "typo"
		w.e.SetSettings(s)
		if plan := w.plan(t); plan.Organization != "fabrikam" || plan.Checkable() != 1 {
			t.Errorf("%s: plan %+v", link, plan)
		}
	}
}

// The organization is set but has no pipeline for the file: it is skipped,
// and the plan says which repository to connect.
func TestAzureGitHubSkippedOffersConnect(t *testing.T) {
	w := newGHWorkspace(t, "fabrikam", "personal")
	w.editRoot(t)
	if plan := w.plan(t); plan.Checkable() != 0 || plan.ConnectRepo != "contoso/payments-api" {
		t.Fatalf("plan: %+v", plan)
	}
}

type noAz struct{}

func (noAz) Token(context.Context, string) (string, error) {
	return "", &azure.SignInError{Message: "no az", Command: "az login", NoCLI: true}
}

// Not signed in: that is the error, not a missing organization.
func TestAzureGitHubNotSignedIn(t *testing.T) {
	w := newGHWorkspace(t, "", "")
	w.e.SetAzureTokens(noAz{})
	w.editRoot(t)
	_, err := w.e.AzurePlan(context.Background(), AzureOptions{Since: "HEAD"})
	var sign *azure.SignInError
	if !errors.As(err, &sign) || !sign.NoCLI {
		t.Fatalf("err: %#v", err)
	}
}
