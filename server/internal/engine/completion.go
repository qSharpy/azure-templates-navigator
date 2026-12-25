package engine

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/qSharpy/azure-templates-navigator/server/internal/pipeline"
)

// predefinedVariables are the ones Azure sets that people use most. The rest
// still work, they are just not suggested.
var predefinedVariables = []string{
	"Agent.BuildDirectory", "Agent.JobName", "Agent.JobStatus", "Agent.Name", "Agent.OS", "Agent.TempDirectory", "Agent.ToolsDirectory",
	"Build.ArtifactStagingDirectory", "Build.BinariesDirectory", "Build.BuildId", "Build.BuildNumber", "Build.DefinitionName",
	"Build.Reason", "Build.Repository.LocalPath", "Build.Repository.Name", "Build.Repository.Uri", "Build.RequestedFor", "Build.RequestedForEmail",
	"Build.SourceBranch", "Build.SourceBranchName", "Build.SourceVersion", "Build.SourceVersionMessage", "Build.SourcesDirectory", "Build.StagingDirectory",
	"Common.TestResultsDirectory", "Environment.Name", "Pipeline.Workspace",
	"System.AccessToken", "System.CollectionUri", "System.DefaultWorkingDirectory", "System.JobAttempt", "System.PullRequest.PullRequestId",
	"System.PullRequest.PullRequestNumber", "System.PullRequest.SourceBranch", "System.PullRequest.TargetBranch",
	"System.StageAttempt", "System.StageName", "System.TeamProject",
}

// maxVariableFiles bounds the pipelines and templates searched for variables.
const maxVariableFiles = 200

type variableChoice struct {
	v    pipeline.Variable
	file string // "" when it is in the file itself
}

// variablesFor lists the variables a file can read: its own, and the ones
// of the pipelines and templates that use it, each with the variable
// templates it includes. Caller holds e.mu.
func (e *Engine) variablesFor(f *fileInfo) []variableChoice {
	var out []variableChoice
	names := map[string]bool{}
	read := map[string]bool{}
	add := func(p string) {
		if read[p] || len(read) >= maxVariableFiles {
			return
		}
		read[p] = true
		vf := e.file(p)
		if vf == nil {
			return
		}
		vs := pipeline.ParseVariables(vf.lines)
		for _, n := range vs.Order {
			if k := strings.ToLower(n); !names[k] {
				names[k] = true
				c := variableChoice{v: vs.Vars[n]}
				if p != f.path {
					c.file = e.relPath(p)
				}
				out = append(out, c)
			}
		}
	}
	seen := map[string]bool{f.path: true}
	for queue := []string{f.path}; len(queue) > 0 && len(read) < maxVariableFiles; queue = queue[1:] {
		add(queue[0])
		for _, ed := range e.edgesOf(queue[0]) {
			if ed.target == "" {
				continue
			}
			if tf := e.file(ed.target); tf != nil && tf.kind == "variables" {
				add(ed.target)
			}
		}
		for _, c := range e.callers(queue[0]) {
			if !seen[c] {
				seen[c] = true
				queue = append(queue, c)
			}
		}
	}
	return out
}

var plainMemberRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// memberOf writes a name as Azure's expressions read it: variables.foo, or
// variables['my.name'].
func memberOf(object, name string) string {
	if plainMemberRe.MatchString(name) {
		return object + "." + name
	}
	return object + "['" + strings.ReplaceAll(name, "'", "''") + "']"
}

// completeExpression completes parameter and variable names inside
// `${{ }}`, `$[ ]` and `$( )`. ok is false when the cursor isn't in one.
// Caller holds e.mu.
func (e *Engine) completeExpression(f *fileInfo, line, col int) ([]CompletionItem, bool) {
	w, ok := pipeline.ExprWordAt(f.lines[line], col)
	if !ok {
		return nil, false
	}
	var items []CompletionItem
	add := func(sort, name, text, filter, detail, doc string) {
		items = append(items, CompletionItem{Label: name, Kind: "value", Detail: detail, Documentation: doc, InsertText: text + w.Close,
			SortText: sort + name, FilterText: filter, ReplaceStart: w.Start, ReplaceEnd: w.End})
	}
	if !w.Macro && !w.Runtime {
		for _, p := range f.params {
			detail := typeLabel(p.Type)
			if p.Required {
				detail += " (required)"
			}
			add("0_", "parameters."+p.Name, memberOf("parameters", p.Name), "parameters."+p.Name, detail, paramDoc(p, e.settings.RequiredParameterColor))
		}
	}
	if strings.HasPrefix(strings.ToLower(w.Text), "parameters.") {
		return items, true // nothing else can match
	}
	variable := func(sort, name, detail string) {
		if w.Macro {
			add(sort, name, name, name, detail, "")
		} else {
			add(sort, "variables."+name, memberOf("variables", name), "variables."+name, detail, "")
		}
	}
	for _, c := range e.variablesFor(f) {
		detail := "variable"
		if c.v.Value != "" {
			detail = "= " + c.v.Value
		}
		if c.file != "" {
			detail += fmt.Sprintf(" · from %s", filepath.Base(c.file))
		}
		variable("1_", c.v.Name, detail)
	}
	for _, n := range predefinedVariables {
		variable("2_", n, "predefined by Azure DevOps")
	}
	return items, true
}

// completeDependsOn completes the names of stages or jobs in dependsOn.
func completeDependsOn(f *fileInfo, line, col int) ([]CompletionItem, bool) {
	d, ok := pipeline.FindDependsOnAt(f.lines, line, col)
	if !ok {
		return nil, false
	}
	var items []CompletionItem
	for i, n := range d.Names {
		items = append(items, CompletionItem{Label: n, InsertText: n, Kind: "value", Detail: d.Kind, SortText: fmt.Sprintf("%03d", i),
			ReplaceStart: d.Start, ReplaceEnd: d.End})
	}
	return items, true
}
