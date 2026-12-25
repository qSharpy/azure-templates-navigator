package engine

import (
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/qSharpy/azure-templates-navigator/server/internal/gitbase"
)

// skipDirs are never searched for pipelines.
var skipDirs = map[string]bool{
	".git": true, "node_modules": true, ".vscode": true, ".idea": true, ".terraform": true, ".venv": true,
	"venv": true, "__pycache__": true, ".gradle": true, ".intellijPlatform": true, ".vscode-test": true,
}

// outputDirs are folder names used for build output, which may hold copies of
// the repository's YAML, but also for sources: many teams keep their
// pipelines in build/. Git knows which: one it ignores is output.
var outputDirs = map[string]bool{
	"build": true, "dist": true, "out": true, "target": true, "bin": true, "obj": true,
}

func isSkippedDir(name string) bool {
	return skipDirs[name] || strings.HasSuffix(name, ".partial")
}

// collectYAML lists the YAML files under root, without the folders in
// skipDirs and the outputDirs git ignores. Caller holds e.mu.
func (e *Engine) collectYAML(root string) []string {
	var out []string
	pending := []string{root}
	for len(pending) > 0 {
		var maybe []string // output folders, looked up in git together
		for _, start := range pending {
			start := start
			_ = filepath.Walk(start, func(p string, info os.FileInfo, err error) error {
				if err != nil {
					return nil
				}
				if info.IsDir() {
					switch {
					case p == start:
					case isSkippedDir(info.Name()):
						return filepath.SkipDir
					case outputDirs[info.Name()]:
						maybe = append(maybe, p)
						return filepath.SkipDir
					}
					return nil
				}
				if isYAML(p) {
					out = append(out, filepath.Clean(p))
				}
				return nil
			})
		}
		e.lookUpOutputDirs(maybe)
		pending = nil
		for _, d := range maybe {
			if !e.ignoredDirs[d] {
				pending = append(pending, d)
			}
		}
	}
	sort.Strings(out)
	return out
}

// lookUpOutputDirs records in e.ignoredDirs which of dirs git ignores (git
// doesn't count one that holds committed files). Outside git, and where git
// may not run (restricted), none is ignored. Caller holds e.mu.
func (e *Engine) lookUpOutputDirs(dirs []string) {
	if e.ignoredDirs == nil {
		e.ignoredDirs = map[string]bool{}
	}
	byRepo := map[string][]string{}
	for _, d := range dirs {
		e.ignoredDirs[d] = false
		// a baseline engine's files all come from a commit
		if e.mirror == nil && !e.restricted {
			top := e.repoRoot(filepath.Dir(d))
			byRepo[top] = append(byRepo[top], d)
		}
	}
	for top, ds := range byRepo {
		if _, err := os.Stat(filepath.Join(top, ".git")); err != nil {
			continue
		}
		r := &gitbase.Repo{Top: top, Git: e.Repos.Config().GitPath}
		var rels []string
		for _, d := range ds {
			rel, _ := filepath.Rel(top, d)
			rels = append(rels, filepath.ToSlash(rel))
		}
		ign := r.Ignored(rels)
		for i, d := range ds {
			if ign[rels[i]] {
				e.ignoredDirs[d] = true
			}
		}
	}
}

// skipped reports whether the scan would leave p out: a build that writes
// YAML to an ignored folder must not add it to the index. Caller holds e.mu.
func (e *Engine) skipped(p string) bool {
	for _, root := range e.roots {
		if !strings.HasPrefix(p, root+string(filepath.Separator)) {
			continue
		}
		skip := false
		rel, _ := filepath.Rel(root, filepath.Dir(p))
		dir := root
		for _, name := range strings.Split(rel, string(filepath.Separator)) {
			if name == "." {
				break
			}
			dir = filepath.Join(dir, name)
			if isSkippedDir(name) {
				skip = true
				break
			}
			if !outputDirs[name] {
				continue
			}
			if _, known := e.ignoredDirs[dir]; !known {
				e.lookUpOutputDirs([]string{dir})
			}
			if e.ignoredDirs[dir] {
				skip = true
				break
			}
		}
		if !skip {
			return false // another root may start below the skipped folder
		}
	}
	return true
}
