package main

import (
	"encoding/json"
	"strings"
)

// One reply never exceeds the host's native.message budget, even for large
// JSON arguments. ID and Name are present only on the first fragment.
type cliCallChunk struct {
	Index     int    `json:"index"`
	ID        string `json:"id,omitempty"`
	Name      string `json:"name,omitempty"`
	Arguments string `json:"arguments"`
}

type cliInvocation struct {
	name string
	args string
}

// SDK MCP calls have JSON-RPC IDs, not model call IDs. Match their full
// (name, arguments) multiset against the assistant blocks, regardless of
// concurrent dispatch order. Only the assistant supplies public call IDs.
type cliToolTurn struct {
	ordered                []string
	calls                  map[string]cliInvocation
	permitted              map[string]cliInvocation
	queued                 map[cliInvocation]int
	results                map[string]bool
	partial                map[string]string
	pendingDelta           bool
	sawStop                bool
	size, queueSize, count int
	text                   strings.Builder
}

func (t *cliToolTurn) init() {
	t.calls = make(map[string]cliInvocation)
	t.permitted = make(map[string]cliInvocation)
	t.queued = make(map[cliInvocation]int)
	t.results = make(map[string]bool)
	t.partial = make(map[string]string)
}

func (b *cliBridge) validStatus(f *cliFrame) bool {
	if (b != nil && f.Session != "" && f.Session != b.session) || len(f.MCPFailed) != 0 || len(f.MCPTimeout) != 0 {
		return false
	}
	if b == nil {
		return len(f.MCPNames) == 0 && f.MCPCount == 0 && f.MCPTotal == 0 && string(f.Event) != `"server"`
	}
	if len(f.MCPNames) > 1 || (len(f.MCPNames) == 1 && f.MCPNames[0] != cliMCPServer) || f.MCPCount > 1 || f.MCPTotal > 1 {
		return false
	}
	switch string(f.Event) {
	case `"start"`, `"finish"`:
		return true
	case `"server"`:
		return f.MCPName == cliMCPServer && (f.MCPState == "connecting" || f.MCPState == "ready")
	}
	return false
}

func (b *cliBridge) invocation(name string, raw json.RawMessage) (cliInvocation, string) {
	fn := b.function(name)
	if fn == nil {
		return cliInvocation{}, "tools"
	}
	args := cliArguments(raw)
	if !fn.schema.accepts(args) {
		return cliInvocation{}, "arguments"
	}
	canonical, err := json.Marshal(args)
	if err != nil {
		return cliInvocation{}, "arguments"
	}
	return cliInvocation{fn.Name, string(canonical)}, ""
}

func (b *cliBridge) permission(id, name string, raw json.RawMessage) string {
	if _, duplicate := b.permitted[id]; duplicate {
		return "tools"
	}
	call, code := b.invocation(name, raw)
	if code != "" {
		return code
	}
	if previous, ok := b.calls[id]; ok && previous != call {
		return "tools"
	}
	if b.single && len(b.permitted) > 0 {
		return "choice"
	}
	b.permitted[id] = call
	return ""
}

func (b *cliBridge) enqueue(alias string, raw json.RawMessage) string {
	call, code := b.invocation(cliMCPPrefix+alias, raw)
	if code != "" {
		return code
	}
	if b.single && b.count > 0 {
		return "choice"
	}
	b.queueSize += len(call.name) + len(call.args)
	if b.queueSize > cliBodyMax {
		return "size"
	}
	b.queued[call]++
	b.count++
	return ""
}

func (b *cliBridge) startBlock(block cliBlock) string {
	if b == nil || !b.listed || !cliCallID.MatchString(block.ID) {
		return "tools"
	}
	fn := b.function(block.Name)
	if fn == nil {
		return "tools"
	}
	b.partial[block.ID] = fn.Name
	b.pendingDelta = true
	return ""
}

func (b *cliBridge) assistant(m cliAssistant) string {
	for _, block := range m.Content {
		switch block.Type {
		case "text":
			if b.text.Len()+len(block.Text) > cliBodyMax {
				return "size"
			}
			b.text.WriteString(block.Text)
		case "thinking", "redacted_thinking":
		case "tool_use":
			if !b.listed || !cliCallID.MatchString(block.ID) {
				return "tools"
			}
			call, code := b.invocation(block.Name, block.Input)
			if code != "" {
				return code
			}
			if old, seen := b.calls[block.ID]; seen {
				if old != call {
					return "tools"
				}
				continue
			}
			if b.single && len(b.ordered) != 0 {
				return "choice"
			}
			b.size += len(block.ID) + len(call.name) + len(call.args)
			if b.size > cliBodyMax {
				return "size"
			}
			b.calls[block.ID] = call
			b.ordered = append(b.ordered, block.ID)
		default:
			return "tools"
		}
	}
	return ""
}

func (b *cliBridge) resultBlocks(m cliAssistant) string {
	if b == nil || b.count == 0 || len(m.Content) == 0 {
		return "tools"
	}
	for _, block := range m.Content {
		if block.Type != "tool_result" || block.Error || !cliCallID.MatchString(block.UseID) || b.results[block.UseID] {
			return "tools"
		}
		// Do not copy tool output, rawResponse, renderer or _meta into replies.
		b.results[block.UseID] = true
	}
	return ""
}

func (b *cliBridge) hasActivity() bool {
	return b != nil && (b.sawStop || len(b.partial)+len(b.calls)+len(b.permitted)+b.count > 0)
}

func (b *cliBridge) checkCalls() string {
	if b.count == 0 || len(b.calls) != b.count {
		return "incomplete"
	}
	for id, call := range b.permitted {
		if b.calls[id] != call {
			return "tools"
		}
	}
	for id := range b.results {
		if _, ok := b.calls[id]; !ok {
			return "tools"
		}
	}
	for id, name := range b.partial {
		call, ok := b.calls[id]
		if !ok || (name != "" && name != call.name) {
			return "incomplete"
		}
	}
	for _, call := range b.calls {
		if b.queued[call] == 0 {
			return "arguments"
		}
		b.queued[call]--
	}
	return ""
}

// CLI 2.192.0 can report the explicit one-turn guard via the general error
// envelope. It is an expected handoff ONLY after the SDK accepted every call
// and the CLI confirmed every receipt. No other error, denial or abort is OK.
func (b *cliBridge) atTurnLimit(f *cliFrame) bool {
	if b == nil || b.count == 0 || len(b.results) != b.count || len(f.ErrorsInfo) != 0 ||
		f.Failed == nil || !*f.Failed || f.Result != "" || f.Terminal != "" {
		return false
	}
	if f.Subtype == "error_max_turns" && len(f.Errors) == 0 {
		return true
	}
	return f.Subtype == "error_during_execution" && len(f.Errors) == 1 && string(f.Errors[0]) == `"Max turns (1) exceeded"`
}

func (s *cliStream) completeCalls(f *cliFrame) string {
	b := s.bridge
	if code := b.checkCalls(); code != "" {
		return code
	}
	if f.Meta.Finish != "" && !cliToolStop(f.Meta.Finish) {
		return "incomplete"
	}
	// Tool turns can include a model preamble. Never use result text, which
	// could be a tool receipt. Reconcile only assistant text and its deltas.
	if b.text.Len() > 0 {
		if !strings.HasPrefix(b.text.String(), s.emitted.String()) {
			return "incomplete"
		}
		s.pending = b.text.String()[s.emitted.Len():]
	}
	if s.emitted.Len()+len(s.pending)+b.size > cliBodyMax {
		return "size"
	}
	for i, id := range b.ordered {
		call := b.calls[id]
		s.calls = append(s.calls, cliCallChunk{i, id, call.name, call.args})
	}
	s.finish = "tool_calls"
	return ""
}

func (s *cliStream) nextCall() cliReply {
	c := s.calls[0]
	n := cliPartSize(c.Arguments)
	if n == len(c.Arguments) {
		s.calls = s.calls[1:]
	} else {
		s.calls[0] = cliCallChunk{Index: c.Index, Arguments: c.Arguments[n:]}
		c.Arguments = c.Arguments[:n]
	}
	return cliReply{Call: &c}
}
