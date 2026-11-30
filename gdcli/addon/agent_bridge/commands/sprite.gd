@tool
extends RefCounted
## `sprite.*` commands: read and write a node's SpriteFrames (used by `gdcli sprite`).
##
## The CLI computes the animations (from a .sprite file or Aseprite tags); this side only reads the
## current SpriteFrames and writes the given animations. Animations not named in a write
## are left untouched (hand-made ones such as `jump`). Frame indices here are Godot's
## (0-based); the CLI already converted from Aseprite's 1-based numbers. `reimport` (res
## paths) are imported first, so a new or changed sheet loads as it is now.

const Common := preload("res://addons/agent_bridge/commands/common.gd")
const Scene := preload("res://addons/agent_bridge/commands/scene.gd")


static func run(command: String, args: Dictionary) -> Dictionary:
	var path := Common.res_path(str(args.get("scene", "")))
	if not path.get_extension() in ["tscn", "scn"] or not ResourceLoader.exists(path):
		return Common.err("unknown-scene", "no scene at %s" % path)
	var scene := load(path) as PackedScene
	if scene == null:
		return Common.err("unknown-scene", "%s is not a PackedScene" % path)
	var root := scene.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
	if root == null:
		return Common.err("instantiate-failed", "cannot instantiate %s" % path)
	var result: Dictionary
	match command:
		"read":
			result = _read(root, args)
		"write":
			result = _write(scene, root, args)
		_:
			result = Common.err("unknown-command", "sprite %s" % command)
	root.free()
	return result


## Returns the node's SpriteFrames, or an error dictionary.
static func _frames_of(root: Node, args: Dictionary) -> Variant:
	var found: Variant = Scene._find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	var node: Node = found
	if not "sprite_frames" in node:
		return Common.err("no-sprite-frames", "%s (%s) has no sprite_frames property" % [root.get_path_to(node), node.get_class()])
	var frames: SpriteFrames = node.get("sprite_frames")
	if frames == null:
		return Common.err("no-sprite-frames", "%s has no SpriteFrames" % root.get_path_to(node))
	return frames


static func _describe(frames: SpriteFrames, anim: StringName) -> Dictionary:
	var out := []
	for i in frames.get_frame_count(anim):
		var tex := frames.get_frame_texture(anim, i)
		var entry := {"duration": frames.get_frame_duration(anim, i), "texture": tex.get_class() if tex else "null"}
		if tex is AtlasTexture:
			var r: Rect2 = tex.region
			entry["atlas"] = tex.atlas.resource_path if tex.atlas else ""
			entry["region"] = [r.position.x, r.position.y, r.size.x, r.size.y]
		elif tex != null and not tex.resource_path.is_empty():
			entry["path"] = tex.resource_path
		out.append(entry)
	return {
		"name": String(anim),
		"speed": frames.get_animation_speed(anim),
		"loop": frames.get_animation_loop(anim),
		"frames": out,
	}


static func _read(root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = _frames_of(root, args)
	if found is Dictionary:
		return found
	var frames: SpriteFrames = found
	var anims := []
	for anim in frames.get_animation_names():
		anims.append(_describe(frames, anim))
	return Common.ok({"animations": anims})


static func _write(scene: PackedScene, root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = Scene._find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	var bad := Scene._check_editable(root, found)
	if not bad.is_empty():
		return bad
	found = _frames_of(root, args)
	if found is Dictionary:
		return found
	var frames: SpriteFrames = found
	var sheet_path := Common.res_path(str(args.get("sheet", "")))
	Common.reimport(args.get("reimport", []))
	if not ResourceLoader.exists(sheet_path):
		return Common.err("unknown-resource", "no texture at %s (is it imported?)" % sheet_path)
	var sheet := load(sheet_path) as Texture2D
	if sheet == null:
		return Common.err("unknown-resource", "%s is not a Texture2D" % sheet_path)

	# Reuse existing AtlasTextures for the same sheet region, so ids stay stable.
	var reuse := {}
	for anim in frames.get_animation_names():
		for i in frames.get_frame_count(anim):
			var tex := frames.get_frame_texture(anim, i)
			if tex is AtlasTexture and tex.atlas == sheet:
				reuse[tex.region] = tex

	var written := []
	for a in args.get("animations", []):
		var anim := StringName(str(a.get("name", "")))
		if frames.has_animation(anim):
			frames.clear(anim)
		else:
			frames.add_animation(anim)
		frames.set_animation_speed(anim, float(a.get("speed", 5.0)))
		frames.set_animation_loop(anim, bool(a.get("loop", true)))
		for f in a.get("frames", []):
			var reg: Array = f.get("region", [0, 0, 0, 0])
			var rect := Rect2(reg[0], reg[1], reg[2], reg[3])
			var tex: AtlasTexture = reuse.get(rect)
			if tex == null:
				tex = AtlasTexture.new()
				tex.atlas = sheet
				tex.region = rect
				reuse[rect] = tex
			frames.add_frame(anim, tex, float(f.get("duration", 1.0)))
		written.append(_describe(frames, anim))

	# A SpriteFrames saved in its own file is saved there; an embedded one with the scene.
	var own_path := frames.resource_path
	if not own_path.is_empty() and not own_path.contains("::"):
		var e := ResourceSaver.save(frames, own_path)
		if e != OK:
			return Common.err("save-failed", "save %s failed: %s" % [own_path, error_string(e)])
	bad = Scene._save(scene, root)
	if not bad.is_empty():
		return bad
	var names := []
	for a in written:
		names.append(a.name)
	var kept := []
	for anim in frames.get_animation_names():
		if not String(anim) in names:
			kept.append(String(anim))
	kept.sort()
	return Common.ok({"written": written, "kept": kept})
