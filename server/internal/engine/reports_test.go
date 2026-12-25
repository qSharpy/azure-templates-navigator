package engine

import (
	"path/filepath"
	"testing"
)

// A verdict is kept until something it covers changes, and callers may
// change the copy they get.
func TestPipelineReportsAreReused(t *testing.T) {
	root, e := newWorkspace(t)
	write(t, root, "a.yml", "trigger: none\nsteps:\n- template: lib/a.yml\n")
	write(t, root, "b.yml", "trigger: none\nsteps:\n- template: missing.yml\n")
	lib := write(t, root, "lib/a.yml", "steps:\n- script: a\n")
	e.Rescan()
	a, b := filepath.Join(root, "a.yml"), filepath.Join(root, "b.yml")
	first := e.PipelineChecks()
	keptA, keptB := e.reports[a], e.reports[b]
	if keptA == nil || keptB == nil {
		t.Fatal("no verdicts kept")
	}
	for i := range first {
		for j := range first[i].Problems {
			first[i].Problems[j].New = true
			first[i].Problems[j].Path = "changed"
		}
	}
	if r, _ := e.PipelineCheck(b); len(r.Problems) != 1 || r.Problems[0].New || r.Problems[0].Path != b {
		t.Errorf("the kept verdict was modified: %+v", r)
	}

	e.OpenDocument(lib, "steps:\n- template: nope.yml\n")
	if r, _ := e.PipelineCheck(a); r.Errors != 1 {
		t.Errorf("a.yml after its template broke: %+v", r)
	}
	if e.reports[b] != keptB {
		t.Error("b.yml was checked again although nothing it uses changed")
	}
}
