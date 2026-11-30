@tool
extends RefCounted
## Shared helpers for agent_bridge command scripts: responses, value syntax, paths.
##
## Values cross the bridge as strings in Godot's literal syntax (var_to_str /
## str_to_var), so anything printed can be pasted back into a write unchanged.
## Resources are the exception: they print as their quoted res:// path, and a quoted
## res:// path written to an Object property is load()ed.


static func ok(result: Variant) -> Dictionary:
	return {"ok": true, "result": result}


static func err(code: String, message: String) -> Dictionary:
	return {"ok": false, "error": {"code": code, "message": message}}


## Formats a value in Godot literal syntax; resources as their quoted path, and node
## references as a NodePath relative to `from` (the node owning the property).
static func fmt(value: Variant, from: Node = null) -> String:
	if value is Resource:
		var path: String = value.resource_path
		if path.is_empty() or path.contains("::"):
			return "<%s>" % value.get_class()
		return var_to_str(path)
	if value is Node and from:
		return var_to_str(from.get_path_to(value))
	if value is Node:
		return "<%s %s>" % [value.get_class(), value.name]
	if value is Object:
		return "<%s>" % value.get_class()
	return var_to_str(value)


## Parses a literal. Returns [true, value] or [false, error dictionary].
static func parse_value(text: String) -> Array:
	var stripped := text.strip_edges()
	if stripped == "null":
		return [true, null]
	var value: Variant = str_to_var(stripped)
	if value == null:
		return [false, err("bad-value", "cannot parse value %s (use Godot literal syntax, e.g. Vector2(1, 2), \"text\", 5, true)" % text)]
	return [true, value]


## Normalizes a project path argument ("level1.tscn" or "res://level1.tscn").
static func res_path(path: String) -> String:
	if path.begins_with("res://"):
		return path
	return "res://" + path.trim_prefix("./").trim_prefix("/")


## Returns the property-list entry for `prop` on `obj`, or an empty dictionary.
static func find_property(obj: Object, prop: String) -> Dictionary:
	for p in obj.get_property_list():
		if p.name == prop:
			return p
	return {}


## Converts a parsed value to fit a property. Returns [true, value] or [false, error].
static func coerce(info: Dictionary, value: Variant, prop: String, node: Node = null) -> Array:
	var want: int = info.get("type", TYPE_NIL)
	var have := typeof(value)
	if want == TYPE_NIL or want == have:
		return [true, value]
	if want == TYPE_OBJECT:
		if value == null:
			return [true, null]
		if value is NodePath and node:
			var target := node.get_node_or_null(value)
			if target == null:
				return [false, err("bad-value", "%s: no node at %s" % [prop, value])]
			return [true, target]
		if value is String and value.begins_with("res://"):
			if not ResourceLoader.exists(value):
				return [false, err("bad-value", "%s: resource not found: %s" % [prop, value])]
			return [true, load(value)]
		return [false, err("bad-value", "%s expects a resource (quoted res:// path), a NodePath or null, got %s" % [prop, type_string(have)])]
	if want == TYPE_FLOAT and have == TYPE_INT:
		return [true, float(value)]
	if want == TYPE_INT and have == TYPE_FLOAT and float(int(value)) == value:
		return [true, int(value)]
	if want == TYPE_STRING_NAME and have == TYPE_STRING:
		return [true, StringName(value)]
	if want == TYPE_NODE_PATH and have == TYPE_STRING:
		return [true, NodePath(value)]
	if want == TYPE_STRING and have == TYPE_STRING_NAME:
		return [true, String(value)]
	return [false, err("bad-value", "%s expects %s, got %s" % [prop, type_string(want), type_string(have)])]


## Makes the editor import each res path (new or changed files) now, so a load right after
## sees the current file. Paths that don't exist are skipped; the load reports them.
static func reimport(paths: Variant) -> void:
	if not paths is Array or paths.is_empty():
		return
	var fs := EditorInterface.get_resource_filesystem()
	var todo := PackedStringArray()
	for p in paths:
		var path := res_path(str(p))
		if FileAccess.file_exists(path):
			fs.update_file(path)
			todo.append(path)
	if not todo.is_empty():
		fs.reimport_files(todo)
