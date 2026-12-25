package pipeline

import (
	"regexp"
	"strings"
)

// ExprWord is the parameter or variable name being typed in an expression.
type ExprWord struct {
	Start, End int    // byte columns of the text to replace
	Text       string // what is typed so far, from Start to the cursor
	// Macro: a `$(name)` macro; otherwise a `${{ }}` or `$[ ]` expression.
	Macro bool
	// Runtime: a `$[ ]` expression, which has variables but no parameters.
	Runtime bool
	// Close is what is missing after the name to end the expression ("" when
	// it is already closed, or when more may follow, as in `eq(parameters.`).
	Close string
}

var (
	exprWordRe  = regexp.MustCompile(`[A-Za-z_][A-Za-z0-9_.-]*$`)
	exprTailRe  = regexp.MustCompile(`^[A-Za-z0-9_-]*`)
	macroWordRe = regexp.MustCompile(`\$\(([A-Za-z0-9_.-]*)$`)
	macroTailRe = regexp.MustCompile(`^[A-Za-z0-9_.-]*`)
)

// ExprWordAt returns the name being typed at byte column col of a line, when
// the cursor is inside `${{ }}`, `$[ ]` or right after `$(`.
func ExprWordAt(line string, col int) (ExprWord, bool) {
	if col < 0 || col > len(line) {
		return ExprWord{}, false
	}
	before, after := line[:col], line[col:]
	open, end, runtime := strings.LastIndex(before, "${{"), "}}", false
	if i := strings.LastIndex(before, "$["); i > open {
		open, end, runtime = i, "]", true
	}
	if open >= 0 {
		body := before[open+len("${{"):]
		if runtime {
			body = before[open+len("$["):]
		}
		if exprOpen(body, end) {
			if inQuotes(body) {
				return ExprWord{}, false
			}
			w := exprWordRe.FindString(body)
			start := col - len(w)
			if start > 0 && strings.IndexByte(").]'", before[start-1]) >= 0 {
				return ExprWord{}, false // a member of something else: `x().y`
			}
			tail := exprTailRe.FindString(after)
			x := ExprWord{Start: start, End: col + len(tail), Text: w, Runtime: runtime}
			if strings.TrimSpace(body[:len(body)-len(w)]) == "" && !strings.Contains(after, end) {
				x.Close = " " + end
			}
			return x, true
		}
	}
	if m := macroWordRe.FindStringSubmatchIndex(before); m != nil {
		tail := macroTailRe.FindString(after)
		x := ExprWord{Start: m[2], End: col + len(tail), Text: before[m[2]:], Macro: true}
		if !strings.HasPrefix(after[len(tail):], ")") {
			x.Close = ")"
		}
		return x, true
	}
	return ExprWord{}, false
}

// exprOpen reports whether an expression whose text up to the cursor is body
// hasn't ended yet. A `$[ ]` may contain `x['y']`.
func exprOpen(body, end string) bool {
	if end == "}}" {
		return !strings.Contains(body, end)
	}
	depth := 0
	for _, c := range body {
		switch c {
		case '[':
			depth++
		case ']':
			if depth == 0 {
				return false
			}
			depth--
		}
	}
	return true
}

func inQuotes(s string) bool { return strings.Count(s, "'")%2 == 1 }

// DependsOnAt describes a dependsOn entry being typed.
type DependsOnAt struct {
	Start, End int      // byte columns of the name to replace
	Names      []string // what it can name, in order: the owner's siblings
	Kind       string   // stage | job
}

var dependsEntryRe = regexp.MustCompile(`^\s*-[ \t]+`)

// FindDependsOnAt returns the stages or jobs that the `dependsOn:` entry at
// (line, col) can name: the other items of the list its stage or job is in,
// without the ones it already names.
func FindDependsOnAt(lines []string, line, col int) (DependsOnAt, bool) {
	if line < 0 || line >= len(lines) || col > len(lines[line]) || len(StripComment(lines[line])) < col && strings.Contains(lines[line][:col], "#") {
		return DependsOnAt{}, false
	}
	key, start := line, -1
	text := lines[line]
	if m := dependsOnRe.FindStringSubmatchIndex(text); m != nil {
		if col < m[4] {
			return DependsOnAt{}, false
		}
		start = m[4]
		if open := strings.IndexByte(text[start:col], '['); open >= 0 {
			if strings.Contains(text[start:col], "]") {
				return DependsOnAt{}, false
			}
			start += open + 1
			if c := strings.LastIndexByte(text[start:col], ','); c >= 0 {
				start += c + 1
			}
			for start < col && text[start] == ' ' {
				start++
			}
		}
	} else if e := dependsEntryRe.FindString(text); e != "" && col >= len(e) {
		start = len(e)
		// the key above the list
		for key = line - 1; key >= 0; key-- {
			l := lines[key]
			if IsBlank(l) || IsComment(l) || Indent(l) == Indent(text) && dependsEntryRe.MatchString(l) {
				continue
			}
			break
		}
		if key < 0 || Indent(lines[key]) > Indent(text) {
			return DependsOnAt{}, false
		}
		if m := dependsOnRe.FindStringSubmatchIndex(StripComment(lines[key])); m == nil || strings.TrimSpace(lines[key][m[4]:m[5]]) != "" {
			return DependsOnAt{}, false
		}
	} else {
		return DependsOnAt{}, false
	}
	mask := BlockScalarMask(lines)
	owner, ok := ownerItem(lines, key)
	if mask[line] || mask[key] || !ok {
		return DependsOnAt{}, false
	}
	end := col
	for end < len(text) && !strings.ContainsRune(" ,]#", rune(text[end])) {
		end++
	}
	out := DependsOnAt{Start: start, End: end, Kind: "stage"}
	if owner.IsJob() {
		out.Kind = "job"
	}
	used := map[string]bool{strings.ToLower(owner.Name): true}
	for _, d := range FindDependsOn(lines) {
		if d.Owner.Line != owner.Line {
			continue
		}
		for _, n := range d.Names {
			if n.Line != line || n.Col != start {
				used[strings.ToLower(n.Name)] = true
			}
		}
	}
	scope := enclosingList(lines, mask, owner.Line)
	for _, it := range FindNamedItems(lines) {
		k := strings.ToLower(it.Name)
		if it.IsJob() != owner.IsJob() || used[k] || IsExpression(it.Name) || enclosingList(lines, mask, it.Line) != scope {
			continue
		}
		used[k] = true
		out.Names = append(out.Names, it.Name)
	}
	return out, true
}

// enclosingList returns the line of the key whose list holds the item on
// line, looking through ${{ }} directives (-1 at the top level).
func enclosingList(lines []string, mask []bool, line int) int {
	ind := Indent(lines[line])
	for j := line - 1; j >= 0; j-- {
		l := lines[j]
		if mask[j] || IsBlank(l) || IsComment(l) {
			continue
		}
		li := Indent(l)
		if li > ind || li == ind && strings.HasPrefix(strings.TrimSpace(l), "-") {
			continue
		}
		if IsControlLine(l) {
			ind = li
			continue
		}
		return j
	}
	return -1
}
