@tool
extends RefCounted
## `scene.*` commands: read scenes (authored or resolved) and edit them.
##
## Writes use the verified editor recipe: instantiate with GEN_EDIT_STATE_INSTANCE,
## modify, pack() back into the loaded PackedScene, ResourceSaver.save() to the same
## path. That keeps ext_resource ids and UIDs stable.

const Common := preload("res://addons/agent_bridge/commands/common.gd")


static func run(command: String, args: Dictionary) -> Dictionary:
	var path := Common.res_path(str(args.get("scene", "")))
	if not path.get_extension() in ["tscn", "scn"] or not ResourceLoader.exists(path):
		return Common.err("unknown-scene", "no scene at %s" % path)
	var scene := load(path) as PackedScene
	if scene == null:
		return Common.err("unknown-scene", "%s is not a PackedScene" % path)
	match command:
		"tree":
			if args.get("resolved", false):
				return _tree_resolved(scene)
			return _tree_authored(scene)
		"get":
			return _with_instance(scene, func(root: Node) -> Dictionary: return _cmd_get(root, args))
		"set":
			return _with_instance(scene, func(root: Node) -> Dictionary: return _cmd_set(scene, root, args))
		"add":
			return _with_instance(scene, func(root: Node) -> Dictionary: return _add(scene, root, args))
		"remove":
			return _with_instance(scene, func(root: Node) -> Dictionary: return _remove(scene, root, args))
	return Common.err("unknown-command", "scene %s" % command)


static func _with_instance(scene: PackedScene, body: Callable) -> Dictionary:
	var root := scene.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if root == null:
		return Common.err("instantiate-failed", "cannot instantiate %s" % scene.resource_path)
	var result: Dictionary = body.call(root)
	root.free()
	return result


# --- tree -------------------------------------------------------------------


static func _tree_authored(scene: PackedScene) -> Dictionary:
	var state := scene.get_state()
	var nodes := []
	for i in state.get_node_count():
		var node_path := String(state.get_node_path(i)).trim_prefix("./")
		var instance := state.get_node_instance(i)
		var props := []
		for j in state.get_node_property_count(i):
			props.append({"name": String(state.get_node_property_name(i, j)), "value": Common.fmt(state.get_node_property_value(i, j))})
		nodes.append({
			"path": node_path,
			"name": String(state.get_node_name(i)),
			"depth": 0 if node_path == "." else node_path.count("/") + 1,
			"type": String(state.get_node_type(i)),
			"instance": instance.resource_path if instance else "",
			"props": props,
		})
	return Common.ok(nodes)


static func _tree_resolved(scene: PackedScene) -> Dictionary:
	var root := scene.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if root == null:
		return Common.err("instantiate-failed", "cannot instantiate %s" % scene.resource_path)
	var nodes := []
	_walk(root, root, nodes)
	root.free()
	return Common.ok(nodes)


static func _walk(root: Node, node: Node, out: Array) -> void:
	var node_path := String(root.get_path_to(node))
	var props := []
	for p in _stored_props(node, false):
		props.append({"name": p, "value": Common.fmt(node.get(p), node)})
	out.append({
		"path": node_path,
		"name": String(node.name),
		"depth": 0 if node_path == "." else node_path.count("/") + 1,
		"type": node.get_class(),
		"instance": node.scene_file_path if node != root else "",
		"props": props,
	})
	for child in node.get_children(true):
		_walk(root, child, out)


## Storage properties of `node`; only those differing from their default unless `all`.
static func _stored_props(node: Node, all: bool) -> Array:
	var names := []
	var script: Script = node.get_script()
	var script_names := _script_prop_names(script) if script else []
	var class_names := []
	for p in ClassDB.class_get_property_list(node.get_class()):
		class_names.append(p.name)
	for p in node.get_property_list():
		if not (p.usage & PROPERTY_USAGE_STORAGE):
			continue
		var name: String = p.name
		if all:
			names.append(name)
			continue
		var value: Variant = node.get(name)
		var default: Variant = null
		var has_default := false
		if name in script_names:
			default = script.get_property_default_value(name)
			has_default = true
		elif name in class_names:
			default = ClassDB.class_get_property_default_value(node.get_class(), name)
			has_default = true
		if not has_default or typeof(value) != typeof(default) or value != default:
			if name == "script" and value == null:
				continue
			names.append(name)
	return names


static func _script_prop_names(script: Script) -> Array:
	var names := []
	for p in script.get_script_property_list():
		names.append(p.name)
	return names


# --- get / set ----------------------------------------------------------------


static func _find_node(root: Node, node_path: String) -> Variant:
	var node := root if node_path in ["", "."] else root.get_node_or_null(NodePath(node_path))
	if node == null:
		return Common.err("unknown-node", "no node %s in %s" % [node_path, root.scene_file_path])
	return node


## Only nodes saved in this scene file can be edited; nodes inside an instanced scene
## belong to that scene (unless its children are marked editable).
static func _check_editable(root: Node, node: Node) -> Dictionary:
	if node == root or node.owner == root:
		return {}
	if node.owner and root.is_editable_instance(node.owner):
		return {}
	var owner_path := node.owner.scene_file_path if node.owner else "?"
	return Common.err("not-editable", "%s belongs to instanced scene %s; edit that scene instead" % [root.get_path_to(node), owner_path])


static func _cmd_get(root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = _find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	var node: Node = found
	var prop := str(args.get("prop", ""))
	var names: Array
	if prop.is_empty():
		names = _stored_props(node, args.get("all", false))
	else:
		if Common.find_property(node, prop).is_empty():
			return Common.err("unknown-property", "%s has no property %s" % [node.get_class(), prop])
		names = [prop]
	var values := []
	for n in names:
		values.append({"name": n, "value": Common.fmt(node.get(n), node)})
	return Common.ok({"node": String(root.get_path_to(node)), "values": values})


## Parses and type-checks assignments, then applies them. Returns {} or an error.
static func _apply(node: Node, assignments: Array, out_values: Array) -> Dictionary:
	var parsed := []
	for a in assignments:
		var prop := str(a.get("prop", ""))
		var info := Common.find_property(node, prop)
		if info.is_empty():
			return Common.err("unknown-property", "%s has no property %s" % [node.get_class(), prop])
		var p := Common.parse_value(str(a.get("value", "")))
		if not p[0]:
			return p[1]
		var c := Common.coerce(info, p[1], prop, node)
		if not c[0]:
			return c[1]
		parsed.append([prop, c[1]])
	for pair in parsed:
		node.set(pair[0], pair[1])
		out_values.append({"name": pair[0], "value": Common.fmt(node.get(pair[0]), node)})
	return {}


static func _save(scene: PackedScene, root: Node) -> Dictionary:
	var e := scene.pack(root)
	if e != OK:
		return Common.err("pack-failed", "pack() failed: %s" % error_string(e))
	e = ResourceSaver.save(scene, scene.resource_path)
	if e != OK:
		return Common.err("save-failed", "save %s failed: %s" % [scene.resource_path, error_string(e)])
	return {}


static func _cmd_set(scene: PackedScene, root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = _find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	var node: Node = found
	var bad := _check_editable(root, node)
	if not bad.is_empty():
		return bad
	var values := []
	bad = _apply(node, args.get("assignments", []), values)
	if not bad.is_empty():
		return bad
	bad = _save(scene, root)
	if not bad.is_empty():
		return bad
	return Common.ok({"node": String(root.get_path_to(node)), "set": values.size(), "values": values})


# --- add / remove -------------------------------------------------------------


static func _add(scene: PackedScene, root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = _find_node(root, str(args.get("parent", "")))
	if found is Dictionary:
		return found
	var parent: Node = found
	var bad := _check_editable(root, parent)
	if not bad.is_empty():
		return bad
	var name := str(args.get("name", ""))
	if name.is_empty() or name.validate_node_name() != name:
		return Common.err("bad-name", "invalid node name %s" % var_to_str(name))
	if parent.has_node(NodePath(name)):
		return Common.err("name-taken", "%s already has a child named %s" % [root.get_path_to(parent), name])
	var node: Node
	var type := str(args.get("type", ""))
	var instance := str(args.get("instance", ""))
	if not instance.is_empty():
		instance = Common.res_path(instance)
		var sub := load(instance) as PackedScene if ResourceLoader.exists(instance) else null
		if sub == null:
			return Common.err("unknown-scene", "no scene at %s" % instance)
		node = sub.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	else:
		if not ClassDB.class_exists(type) or not ClassDB.can_instantiate(type) or not ClassDB.is_parent_class(type, "Node"):
			return Common.err("unknown-type", "%s is not an instantiable Node class" % type)
		node = ClassDB.instantiate(type)
	node.name = name
	parent.add_child(node)
	node.owner = root
	var values := []
	bad = _apply(node, args.get("assignments", []), values)
	if bad.is_empty():
		bad = _save(scene, root)
	if not bad.is_empty():
		return bad
	return Common.ok({"added": String(root.get_path_to(node)), "values": values})


static func _remove(scene: PackedScene, root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = _find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	var node: Node = found
	if node == root:
		return Common.err("bad-node", "cannot remove the scene root")
	var bad := _check_editable(root, node)
	if not bad.is_empty():
		return bad
	var removed := String(root.get_path_to(node))
	node.get_parent().remove_child(node)
	node.free()
	bad = _save(scene, root)
	if not bad.is_empty():
		return bad
	return Common.ok({"removed": removed})
