package engine

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func indexed(e *Engine) []string {
	var out []string
	for _, p := range e.WorkspaceFiles() {
		out = append(out, e.relPath(p))
	}
	return out
}

// Pipelines often live in build/. The same names are used for build output,
// which git ignores.
func TestScanFindsPipelinesInBuildFolders(t *testing.T) {
	const pipe = "trigger: none\nsteps:\n- script: a\n"
	root, e := gitWorkspace(t, map[string]string{
		".gitignore":                    "bin/\nout\n",
		"build/azure-pipelines.yml":     pipe,
		"build/bin/kept.yml":            pipe, // committed although ignored (git add -f)
		"src/target/deploy.yml":         pipe,
		"node_modules/x/build/pipe.yml": pipe,
	})
	write(t, root, "src/bin/copy.yml", pipe)
	write(t, root, "out/copy.yml", pipe)
	e.Rescan()
	want := []string{"build/azure-pipelines.yml", "build/bin/kept.yml", "src/target/deploy.yml"}
	if got := indexed(e); !reflect.DeepEqual(got, want) {
		t.Errorf("indexed %v, want %v", got, want)
	}
	// what the base commit holds is what the workspace holds
	if r := e.Changes(); !r.Available || len(r.Files) != 0 || len(r.Pipelines) != 0 {
		t.Errorf("unchanged checkout compares as %+v", r)
	}

	// a build writes its output: not indexed, also in a folder that is new
	for _, rel := range []string{"src/bin/new.yml", "src/lib/bin/new.yml", "node_modules/y.yml"} {
		e.FileChanged(write(t, root, rel, pipe))
	}
	if got := indexed(e); !reflect.DeepEqual(got, want) {
		t.Errorf("after a build: indexed %v, want %v", got, want)
	}
	e.FileChanged(write(t, root, "build/new.yml", pipe))
	if got := indexed(e); len(got) != 4 {
		t.Errorf("a new pipeline in build/ is missing: %v", got)
	}
}

func TestScanOutsideGit(t *testing.T) {
	root, e := newWorkspace(t)
	write(t, root, "build/azure-pipelines.yml", "trigger: none\nsteps: []\n")
	e.Rescan()
	found := false
	for _, r := range indexed(e) {
		found = found || r == "build/azure-pipelines.yml"
	}
	if !found {
		t.Error("build/ is skipped outside git")
	}
}

// A folder that isn't trusted is read, but nothing in it leads to a program
// being run: git is replaced by a script that leaves a trace.
func TestRestrictedRunsNothing(t *testing.T) {
	root, _ := gitWorkspace(t, map[string]string{
		"build/azure-pipelines.yml": "trigger: none\nresources:\n  repositories:\n  - repository: tools\n    type: github\n    name: o/tools\n    endpoint: x\nsteps:\n- template: a.yml@tools\n- template: missing.yml\n",
		ProjectConfigFile:           `{"repositories": {"localPaths": {"tools": "elsewhere"}}}`,
	})
	trace := filepath.Join(t.TempDir(), "ran")
	git := filepath.Join(t.TempDir(), "git")
	if err := os.WriteFile(git, []byte("#!/bin/sh\ntouch '"+trace+"'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	s := DefaultSettings()
	s.Repositories.GitPath = git
	s.Repositories.CacheDir = filepath.Join(t.TempDir(), "cache")
	s.Repositories.PreferLocalClones = false
	e := New([]string{root}, s)
	e.BaselineDir = t.TempDir()
	e.SetRestricted(true)
	e.Rescan()

	reps := e.PipelineChecks()
	if len(reps) != 1 || reps[0].Errors != 1 {
		t.Fatalf("pipelines are still checked: %+v", reps)
	}
	if r := e.Changes(); r.Available || r.Reason == "" {
		t.Errorf("changes: %+v", r)
	}
	if b := e.ChangeBases(); len(b) != 0 {
		t.Errorf("bases: %+v", b)
	}
	if err := e.SetChangesBase("HEAD"); err == nil {
		t.Error("SetChangesBase works")
	}
	rs := e.Repositories()
	if len(rs) != 1 || rs[0].Location.Dir != "" && rs[0].Location.Source == "local" {
		t.Errorf("the folder's config file is used: %+v", rs)
	}
	d := e.RepoDecls()[0]
	if _, err := e.Repos.Fetch(d.Decl, d.Remote); err == nil {
		t.Error("fetching works")
	}
	if _, err := e.AzurePlan(context.Background(), AzureOptions{}); err == nil {
		t.Error("AzurePlan works")
	}
	if _, err := os.Stat(trace); err == nil {
		t.Fatal("git was run")
	}

	e.SetRestricted(false)
	e.Rescan()
	if rs := e.Repositories(); rs[0].Location.Source != "local" {
		t.Errorf("trusted: the config file should be used: %+v", rs)
	}
}
