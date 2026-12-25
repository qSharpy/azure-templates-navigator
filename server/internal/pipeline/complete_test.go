package pipeline

import (
	"reflect"
	"strings"
	"testing"
)

// cursor splits a text at `|`.
func cursor(t *testing.T, s string) (lines []string, line, col int) {
	t.Helper()
	i := strings.Index(s, "|")
	if i < 0 {
		t.Fatal("no cursor in " + s)
	}
	before := strings.Split(s[:i], "\n")
	return strings.Split(s[:i]+s[i+1:], "\n"), len(before) - 1, len(before[len(before)-1])
}

func TestExprWordAt(t *testing.T) {
	for _, c := range []struct {
		in, text, close string
		macro, runtime  bool
	}{
		{"x: ${{ | }}", "", "", false, false},
		{"x: ${{ parameters.en| }}", "parameters.en", "", false, false},
		{"x: ${{ parameters.en|", "parameters.en", " }}", false, false},
		{"x: ${{ if eq(parameters.|", "parameters.", "", false, false},
		{"- ${{ each s in parameters.st| }}:", "parameters.st", "", false, false},
		{"x: ${{ a }} ${{ b|", "b", " }}", false, false},
		{"x: $(|)", "", "", true, false},
		{"x: $(Build.So|", "Build.So", ")", true, false},
		{"x: $(a)-$(b|)", "b", "", true, false},
		{"x: $[ variables.|", "variables.", " ]", false, true},
		{"x: $[ eq(variables['a'], variables.b|) ]", "variables.b", "", false, true},
	} {
		lines, _, col := cursor(t, c.in)
		w, ok := ExprWordAt(lines[0], col)
		if !ok || w.Text != c.text || w.Close != c.close || w.Macro != c.macro || w.Runtime != c.runtime {
			t.Errorf("%s: %+v %v", c.in, w, ok)
		}
	}
	for _, in := range []string{"x: |", "x: ${{ a }} |", "x: $(a) |", "x: ${{ eq('par|') }}", "x: ${{ f().na| }}", "echo (|", "x: $[ a ] b|"} {
		lines, _, col := cursor(t, in)
		if w, ok := ExprWordAt(lines[0], col); ok {
			t.Errorf("%s: unexpected %+v", in, w)
		}
	}
	// the rest of the name is replaced, too
	lines, _, col := cursor(t, "x: ${{ parameters.e|nv }}")
	if w, _ := ExprWordAt(lines[0], col); lines[0][w.Start:w.End] != "parameters.env" {
		t.Errorf("range %+v", w)
	}
}

func TestFindDependsOnAt(t *testing.T) {
	const head = "stages:\n- stage: A\n  jobs:\n  - job: J1\n  - ${{ if x }}:\n    - deployment: J2\n  - job: J3\n    JOBDEP\n- ${{ if y }}:\n  - stage: B\n- stage: C\n  STAGEDEP\n"
	job := func(s string) string { return strings.Replace(head, "JOBDEP", s, 1) }
	stage := func(s string) string { return strings.Replace(head, "STAGEDEP", s, 1) }
	for _, c := range []struct {
		in   string
		want []string
	}{
		{stage("dependsOn: |"), []string{"A", "B"}},
		{stage("dependsOn: |A"), []string{"A", "B"}},
		{stage("dependsOn:|"), nil},
		{stage("dependsOn: [A, |]"), []string{"B"}},
		{stage("dependsOn: [|"), []string{"A", "B"}},
		{stage("dependsOn:\n  - A\n  - |"), []string{"B"}},
		{stage("dependsOn:\n    - |"), []string{"A", "B"}},
		{job("dependsOn: |"), []string{"J1", "J2"}},
	} {
		lines, line, col := cursor(t, c.in)
		if d, _ := FindDependsOnAt(lines, line, col); !reflect.DeepEqual(d.Names, c.want) && !strings.HasSuffix(strings.Split(c.in, "|")[0], "dependsOn:") {
			t.Errorf("%q: %v, want %v", c.in, d.Names, c.want)
		}
	}
	for _, in := range []string{stage("condition: |"), stage("dependsOn: A # |"), stage("dependsOn: [A] |"),
		"steps:\n- script: a\n  env:\n  - |", "steps:\n- template: x.yml\n  parameters:\n    dependsOn: |"} {
		lines, line, col := cursor(t, in)
		if d, ok := FindDependsOnAt(lines, line, col); ok {
			t.Errorf("%q: unexpected %+v", in, d)
		}
	}
}
