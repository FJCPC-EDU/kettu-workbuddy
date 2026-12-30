package main

import (
	"encoding/json"
	"math"
	"reflect"
	"regexp"
	"strings"
	"unicode/utf8"
)

// No schema loaders, filesystem references or executable validators. The
// SDK server accepts object arguments and validates the caller's schema here,
// including local definitions, before acknowledging any tools/call.
type cliSchema struct {
	root     map[string]any
	patterns map[string]*regexp.Regexp
}

func cliArguments(raw []byte) map[string]any {
	var obj map[string]any
	if len(raw) > cliBodyMax || !utf8.Valid(raw) || json.Unmarshal(raw, &obj) != nil {
		return nil
	}
	return obj
}

func (s *cliSchema) localRef(ref string) any {
	if ref == "#" {
		return s.root
	}
	if !strings.HasPrefix(ref, "#/") {
		return nil
	}
	// Only schema-valued paths are valid. Never interpret annotation data
	// (for example an arbitrary object in default) as compiled constraints.
	var node any = s.root
	parts := strings.Split(ref[2:], "/")
	for len(parts) >= 2 {
		switch parts[0] {
		case "$defs", "definitions", "properties", "dependentSchemas", "patternProperties":
		default:
			return nil
		}
		rule, _ := node.(map[string]any)
		entries, _ := rule[parts[0]].(map[string]any)
		node = entries[strings.ReplaceAll(strings.ReplaceAll(parts[1], "~1", "/"), "~0", "~")]
		parts = parts[2:]
	}
	if len(parts) != 0 {
		return nil
	}
	return node
}

func cliTypeNames(v any) []any {
	if a, ok := v.([]any); ok {
		return a
	}
	return []any{v}
}

func (s *cliSchema) prepare(raw any, depth int) bool {
	if depth > 64 {
		return false
	}
	if _, ok := raw.(bool); ok {
		return true
	}
	schema, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	for key, value := range schema {
		switch key {
		case "title", "description", "default", "examples", "example", "format", "$schema", "$comment", "deprecated", "readOnly", "writeOnly":
			// JSON Schema annotations have no validation or I/O behavior.
		case "$ref":
			ref, _ := value.(string)
			if s.localRef(ref) == nil {
				return false
			}
		case "type":
			types := cliTypeNames(value)
			if len(types) == 0 {
				return false
			}
			for _, t := range types {
				switch t {
				case "object", "array", "string", "number", "integer", "boolean", "null":
				default:
					return false
				}
			}
		case "properties", "patternProperties", "definitions", "$defs", "dependentSchemas":
			entries, ok := value.(map[string]any)
			if !ok {
				return false
			}
			for name, sub := range entries {
				if (key == "patternProperties" && !s.compile(name)) || !s.prepare(sub, depth+1) {
					return false
				}
			}
		case "items", "contains", "additionalProperties", "propertyNames", "not", "if", "then", "else":
			if !s.prepare(value, depth+1) {
				return false
			}
		case "anyOf", "oneOf", "allOf", "prefixItems", "enum", "required":
			items, ok := value.([]any)
			if !ok || (key != "required" && len(items) == 0) {
				return false
			}
			for _, item := range items {
				if key == "required" {
					if _, ok := item.(string); !ok {
						return false
					}
				} else if key != "enum" && !s.prepare(item, depth+1) {
					return false
				}
			}
		case "const":
		case "uniqueItems", "nullable":
			if _, ok := value.(bool); !ok {
				return false
			}
		case "pattern":
			pattern, ok := value.(string)
			if !ok || !s.compile(pattern) {
				return false
			}
		case "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf":
			if n, ok := value.(float64); !ok || (key == "multipleOf" && n <= 0) {
				return false
			}
		case "minProperties", "maxProperties", "minItems", "maxItems", "minLength", "maxLength", "minContains", "maxContains":
			if n, ok := value.(float64); !ok || n < 0 || n != math.Trunc(n) {
				return false
			}
		default:
			// Do not silently drop an assertion we cannot enforce.
			if !strings.HasPrefix(key, "x-") {
				return false
			}
		}
	}
	return true
}

func (s *cliSchema) compile(pattern string) bool {
	if len(pattern) > 4096 {
		return false
	}
	compiled, err := regexp.Compile(pattern)
	if err != nil {
		return false
	}
	if s.patterns == nil {
		s.patterns = make(map[string]*regexp.Regexp)
	}
	s.patterns[pattern] = compiled
	return true
}

func cliMatchesType(rawType, v any) bool {
	if rawType == nil {
		return true
	}
	for _, typ := range cliTypeNames(rawType) {
		switch x := v.(type) {
		case map[string]any:
			if typ == "object" {
				return true
			}
		case []any:
			if typ == "array" {
				return true
			}
		case string:
			if typ == "string" {
				return true
			}
		case float64:
			if typ == "number" || (typ == "integer" && x == math.Trunc(x)) {
				return true
			}
		case bool:
			if typ == "boolean" {
				return true
			}
		case nil:
			if typ == "null" {
				return true
			}
		}
	}
	return false
}

func cliSizeBounds(schema map[string]any, unit string, n int) bool {
	min, _ := schema["min"+unit].(float64)
	max, limited := schema["max"+unit].(float64)
	return float64(n) >= min && (!limited || float64(n) <= max)
}

// Limit work even for cyclic references or a combinatorial anyOf/oneOf.
func (s *cliSchema) accepts(args map[string]any) bool {
	budget := 1 << 18
	return args != nil && s.match(s.root, args, 0, &budget) && budget >= 0
}

func (s *cliSchema) match(raw, v any, depth int, budget *int) bool {
	*budget--
	if *budget < 0 || depth > 64 {
		*budget = -1
		return false
	}
	if accept, ok := raw.(bool); ok {
		return accept
	}
	rule, ok := raw.(map[string]any)
	if !ok || (!cliMatchesType(rule["type"], v) && !(rule["nullable"] == true && v == nil)) {
		return false
	}
	test := func(sub, val any) bool { return s.match(sub, val, depth+1, budget) }
	if ref, ok := rule["$ref"].(string); ok && !test(s.localRef(ref), v) {
		return false
	}
	if val, ok := rule["const"]; ok && !reflect.DeepEqual(v, val) {
		return false
	}
	if vals, ok := rule["enum"].([]any); ok {
		found := false
		for _, val := range vals {
			if reflect.DeepEqual(v, val) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	if sub, ok := rule["not"]; ok && test(sub, v) {
		return false
	}
	if sub, ok := rule["if"]; ok {
		branch := "else"
		if test(sub, v) {
			branch = "then"
		}
		if constraint, ok := rule[branch]; ok && !test(constraint, v) {
			return false
		}
	}
	for _, kind := range []string{"oneOf", "anyOf", "allOf"} {
		if list, ok := rule[kind].([]any); ok {
			matches := 0
			for _, sub := range list {
				if test(sub, v) {
					matches++
				}
				if *budget < 0 {
					return false
				}
			}
			if matches == 0 || (kind == "oneOf" && matches != 1) || (kind == "allOf" && matches != len(list)) {
				return false
			}
		}
	}
	switch val := v.(type) {
	case map[string]any:
		if !cliSizeBounds(rule, "Properties", len(val)) {
			return false
		}
		required, _ := rule["required"].([]any)
		for _, name := range required {
			if _, ok := val[name.(string)]; !ok {
				return false
			}
		}
		props, _ := rule["properties"].(map[string]any)
		patterns, _ := rule["patternProperties"].(map[string]any)
		deps, _ := rule["dependentSchemas"].(map[string]any)
		for name, value := range val {
			if names, ok := rule["propertyNames"]; ok && !test(names, name) {
				return false
			}
			if dep, ok := deps[name]; ok && !test(dep, val) {
				return false
			}
			prop, known := props[name]
			if known && !test(prop, value) {
				return false
			}
			for pattern, sub := range patterns {
				*budget--
				if *budget < 0 {
					return false
				}
				if s.patterns[pattern].MatchString(name) {
					if !test(sub, value) {
						return false
					}
					known = true
				}
			}
			if extra, ok := rule["additionalProperties"]; ok && !known && !test(extra, value) {
				return false
			}
		}
	case []any:
		if !cliSizeBounds(rule, "Items", len(val)) {
			return false
		}
		prefix, _ := rule["prefixItems"].([]any)
		seen := make(map[string]bool)
		matches := 0
		for i, item := range val {
			sub, ok := rule["items"]
			if i < len(prefix) {
				sub, ok = prefix[i], true
			}
			if ok && !test(sub, item) {
				return false
			}
			if rule["uniqueItems"] == true {
				key, _ := json.Marshal(item)
				if seen[string(key)] {
					return false
				}
				seen[string(key)] = true
			}
			if sub, ok := rule["contains"]; ok && test(sub, item) {
				matches++
			}
			if *budget < 0 {
				return false
			}
		}
		if _, ok := rule["contains"]; ok && (!cliSizeBounds(rule, "Contains", matches) || (matches == 0 && rule["minContains"] == nil)) {
			return false
		}
	case string:
		if !cliSizeBounds(rule, "Length", utf8.RuneCountInString(val)) {
			return false
		}
		if pattern, ok := rule["pattern"].(string); ok && !s.patterns[pattern].MatchString(val) {
			return false
		}
	case float64:
		if min, ok := rule["minimum"].(float64); ok && val < min {
			return false
		}
		if max, ok := rule["maximum"].(float64); ok && val > max {
			return false
		}
		if min, ok := rule["exclusiveMinimum"].(float64); ok && val <= min {
			return false
		}
		if max, ok := rule["exclusiveMaximum"].(float64); ok && val >= max {
			return false
		}
		if n, ok := rule["multipleOf"].(float64); ok && math.Abs(val/n-math.Round(val/n)) > 1e-9 {
			return false
		}
	}
	return true
}
