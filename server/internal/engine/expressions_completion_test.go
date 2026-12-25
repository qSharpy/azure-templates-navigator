package engine

import (
	"path/filepath"
	"strings"
	"testing"
)

// accept completes at `|` in text and returns the line after accepting label.
func accept(t *testing.T, e *Engine, path, text, label string) string {
	t.Helper()
	i := strings.Index(text, "|")
	before := strings.Split(text[:i], "\n")
	line, col := len(before)-1, len(before[len(before)-1])
	text = text[:i] + text[i+1:]
	e.OpenDocument(path, text)
	var got []string
	for _, it := range e.Complete(path, line, col) {
		if it.Label == label {
			l := strings.Split(text, "\n")[line]
			return l[:it.ReplaceStart] + it.InsertText + l[it.ReplaceEnd:]
		}
		got = append(got, it.Label)
	}
	t.Fatalf("no %q in %v", label, got)
	return ""
}

func TestExpressionCompletion(t *testing.T) {
	root, e := newWorkspace(t)
	write(t, root, "vars/common.yml", "variables:\n  shared: 1\n")
	write(t, root, "main.yml", "trigger: none\nvariables:\n- name: region\n  value: westeurope\n- name: my.dotted\n  value: x\n- template: vars/common.yml\nsteps:\n- template: templates/uses.yml\n")
	p := write(t, root, "templates/uses.yml", "steps: []\n")
	e.Rescan()
	const head = "parameters:\n- name: env\n  type: string\n- name: my-param\n  default: a\nsteps:\n"
	for _, c := range []struct{ in, label, want string }{
		{"- script: echo ${{ parameters.|", "parameters.env", "- script: echo ${{ parameters.env }}"},
		{"- script: echo ${{ | }}", "parameters.env", "- script: echo ${{ parameters.env }}"},
		{"- script: echo ${{ par| }}", "parameters.my-param", "- script: echo ${{ parameters['my-param'] }}"},
		{"- ${{ if eq(parameters.|, 'a') }}:", "parameters.env", "- ${{ if eq(parameters.env, 'a') }}:"},
		// variables of the pipeline that uses the template, and of its variable templates
		{"- script: echo $(|)", "region", "- script: echo $(region)"},
		{"- script: echo $(|", "shared", "- script: echo $(shared)"},
		{"- script: echo $(Build.S|)", "Build.SourceBranchName", "- script: echo $(Build.SourceBranchName)"},
		{"- script: echo ${{ variables.| }}", "variables.my.dotted", "- script: echo ${{ variables['my.dotted'] }}"},
		{"- script: a\n  condition: $[ eq(variables.|, 1) ]", "variables.region", "  condition: $[ eq(variables.region, 1) ]"},
	} {
		if got := accept(t, e, p, head+c.in+"\n", c.label); got != c.want {
			t.Errorf("%s: %q, want %q", c.in, got, c.want)
		}
	}
	// inside a script block
	text := head + "- script: |-\n    echo $(reg\n"
	e.OpenDocument(p, text)
	found := false
	for _, it := range e.Complete(p, 7, len("    echo $(reg")) {
		found = found || it.Label == "region" && it.InsertText == "region)" && strings.Contains(it.Detail, "main.yml")
	}
	if !found {
		t.Error("no variables inside a script block")
	}

	pipe := filepath.Join(root, "stages.yml")
	if got := accept(t, e, pipe, "trigger: none\nstages:\n- stage: A\n- stage: B\n  dependsOn: |\n", "A"); got != "  dependsOn: A" {
		t.Errorf("dependsOn: %q", got)
	}
}
