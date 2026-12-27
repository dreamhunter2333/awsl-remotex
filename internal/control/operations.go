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

func choice(values ...any) *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: values}
}

func coordinate() *jsonschema.Schema { return integer(0, 65535) }

func captureObject(props properties, required ...string) *jsonschema.Schema {
	props["capture"] = &jsonschema.Schema{Type: "boolean"}
	props["showCursor"] = &jsonschema.Schema{Type: "boolean"}
	props["format"] = choice("jpeg", "png", "webp")
	props["quality"] = integer(1, 100)
	props["waitMs"] = wait
	props["region"] = object(properties{
		"x": coordinate(), "y": coordinate(), "width": integer(1, 65535), "height": integer(1, 65535),
	}, "x", "y", "width", "height")
	return object(props, required...)
}

var (
	session      = &jsonschema.Schema{Type: "string", Pattern: `^[a-f0-9-]{36}$`}
	wait         = integer(0, 5000)
	chord        = &jsonschema.Schema{Type: "string", MinLength: new(1), MaxLength: new(80)}
	text         = &jsonschema.Schema{Type: "string", MinLength: new(1), MaxLength: new(2000)}
	point        = object(properties{"x": coordinate(), "y": coordinate()}, "x", "y")
	steps        = integer(1, 20)
	ListAssets   = operation("list_assets", object(nil))
	ListSessions = operation("list_sessions", object(nil))
	Connect      = operation("connect", captureObject(properties{
		"assetId": {Type: "string", Pattern: assetID.String()}, "width": integer(640, 2560), "height": integer(480, 1600),
	}, "assetId"))
	Screenshot = operation("screenshot", object(properties{
		"sessionId": session, "waitMs": wait, "showCursor": {Type: "boolean"},
	}, "sessionId"))
	Mouse = operation("mouse", object(properties{
		"sessionId": session, "waitMs": wait, "x": coordinate(), "y": coordinate(),
		"action": choice("move", "click", "double_click", "drag", "up", "down"),
		"button": choice("left", "middle", "right"), "to": point, "steps": steps,
	}, "sessionId", "action", "x", "y"))
	PressKey = operation("press_key", object(properties{
		"sessionId": session, "waitMs": wait, "key": chord,
	}, "sessionId", "key"))
	TypeText = operation("type_text", object(properties{
		"sessionId": session, "waitMs": wait, "text": text,
	}, "sessionId", "text"))
	Computer = operation("computer", captureObject(properties{
		"sessionId": session,
		"actions": {Type: "array", MaxItems: new(12), Items: &jsonschema.Schema{AnyOf: []*jsonschema.Schema{
			object(properties{"action": choice("move", "click", "double_click"), "x": coordinate(), "y": coordinate(), "button": choice("left", "middle", "right")}, "action", "x", "y"),
			object(properties{"action": choice("drag"), "x": coordinate(), "y": coordinate(), "to": point, "button": choice("left", "middle", "right")}, "action", "x", "y", "to"),
			object(properties{"action": choice("up", "down"), "x": coordinate(), "y": coordinate(), "steps": steps}, "action", "x", "y"),
			object(properties{"action": choice("key"), "key": chord}, "action", "key"),
			object(properties{"action": choice("type"), "text": text}, "action", "text"),
			object(properties{"action": choice("wait"), "ms": integer(1, 1000)}, "action", "ms"),
		}}},
		"waitFor": choice("auto", "none"), "timeoutMs": integer(1, 5000),
	}, "sessionId", "actions"))
	Disconnect = operation("disconnect", object(properties{"sessionId": session}, "sessionId"))
)
