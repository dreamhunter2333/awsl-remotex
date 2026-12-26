package control

import (
	"regexp"

	"github.com/google/jsonschema-go/jsonschema"
)

var assetID = regexp.MustCompile(`^[a-f0-9]{32}$`)

type properties = map[string]*jsonschema.Schema

func object(props properties, required ...string) *jsonschema.Schema {
	return &jsonschema.Schema{Type: "object", Properties: props, Required: required, AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}}}
}

func integer(low, high float64) *jsonschema.Schema {
	return &jsonschema.Schema{Type: "integer", Minimum: &low, Maximum: &high}
}

func ValidAssetID(id string) bool { return assetID.MatchString(id) }

type Operation struct {
	name   string
	schema *jsonschema.Schema
	input  *jsonschema.Resolved
}

func (op Operation) Schema() *jsonschema.Schema { return op.schema }

func operation(name string, schema *jsonschema.Schema) Operation {
	input, err := schema.Resolve(nil)
	if err != nil {
		panic(err)
	}
	return Operation{name, schema, input}
}

var (
	session      = &jsonschema.Schema{Type: "string", Pattern: `^[a-f0-9-]{36}$`}
	wait         = integer(0, 5000)
	ListAssets   = operation("list_assets", object(nil))
	ListSessions = operation("list_sessions", object(nil))
	Connect      = operation("connect", object(properties{
		"assetId": {Type: "string", Pattern: assetID.String()}, "width": integer(640, 2560), "height": integer(480, 1600),
	}, "assetId"))
	Screenshot = operation("screenshot", object(properties{
		"sessionId": session, "waitMs": wait, "showCursor": {Type: "boolean"},
	}, "sessionId"))
	Mouse = operation("mouse", object(properties{
		"sessionId": session, "waitMs": wait, "x": integer(0, 65535), "y": integer(0, 65535),
		"action": {Type: "string", Enum: []any{"move", "click", "double_click", "drag", "up", "down"}},
		"button": {Type: "string", Enum: []any{"left", "middle", "right"}},
		"to":     object(properties{"x": integer(0, 65535), "y": integer(0, 65535)}, "x", "y"), "steps": integer(1, 20),
	}, "sessionId", "action", "x", "y"))
	PressKey = operation("press_key", object(properties{
		"sessionId": session, "waitMs": wait, "key": {Type: "string", MinLength: new(1), MaxLength: new(80)},
	}, "sessionId", "key"))
	TypeText = operation("type_text", object(properties{
		"sessionId": session, "waitMs": wait, "text": {Type: "string", MinLength: new(1), MaxLength: new(2000)},
	}, "sessionId", "text"))
	Disconnect = operation("disconnect", object(properties{"sessionId": session}, "sessionId"))
)
