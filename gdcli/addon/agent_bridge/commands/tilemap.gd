@tool
extends RefCounted
## `tilemap.*` commands: read a TileMapLayer's cells through the TileMapLayer API (never by
## decoding `tile_map_data`) and edit them: set / erase single tiles, and paint terrain with
## Godot's own solver (`set_cells_terrain_connect`, as the editor's terrain brush does).
##
## Args: {"scene", "node", ...}. Rects are [x, y, w, h] in map cells. Writes save the scene
## through the same pack + same-path save as `scene set`.

const Common := preload("res://addons/agent_bridge/commands/common.gd")
const Scene := preload("res://addons/agent_bridge/commands/scene.gd")

## Regions read without an explicit rect are capped at this many cells per side.
const MAX_REGION := 200
## Collision coverage is sampled on a SUBSAMPLE x SUBSAMPLE grid per pixel.
const SUBSAMPLE := 2
const CORNERS := [
	TileSet.CELL_NEIGHBOR_TOP_LEFT_CORNER,
	TileSet.CELL_NEIGHBOR_TOP_RIGHT_CORNER,
	TileSet.CELL_NEIGHBOR_BOTTOM_LEFT_CORNER,
	TileSet.CELL_NEIGHBOR_BOTTOM_RIGHT_CORNER,
]


static func run(command: String, args: Dictionary) -> Dictionary:
	var path := Common.res_path(str(args.get("scene", "")))
	if not path.get_extension() in ["tscn", "scn"] or not ResourceLoader.exists(path):
		return Common.err("unknown-scene", "no scene at %s" % path)
	var scene := load(path) as PackedScene
	if scene == null:
		return Common.err("unknown-scene", "%s is not a PackedScene" % path)
	if not command in ["info", "dump", "solid", "cell", "set", "erase", "paint"]:
		return Common.err("unknown-command", "tilemap %s" % command)
	return Scene._with_instance(scene, func(root: Node) -> Dictionary: return _dispatch(command, scene, root, args))


static func _dispatch(command: String, scene: PackedScene, root: Node, args: Dictionary) -> Dictionary:
	var found: Variant = Scene._find_node(root, str(args.get("node", "")))
	if found is Dictionary:
		return found
	if not found is TileMapLayer:
		return Common.err("not-a-tilemap", "%s is a %s, not a TileMapLayer" % [args.get("node"), found.get_class()])
	var layer: TileMapLayer = found
	if layer.tile_set == null:
		return Common.err("no-tileset", "%s has no tile_set" % args.get("node"))
	if command in ["set", "erase", "paint"]:
		var bad := Scene._check_editable(root, layer)
		if not bad.is_empty():
			return bad
	match command:
		"info":
			return _info(layer)
		"dump":
			return _dump(layer, args)
		"solid":
			return _solid(layer, args)
		"cell":
			return _cell(layer, args)
		"set":
			return _set_tile(scene, root, layer, args)
		"erase":
			return _erase(scene, root, layer, args)
		"paint":
			return _paint(scene, root, layer, args)
	return Common.err("unknown-command", "tilemap %s" % command)


# --- helpers ------------------------------------------------------------------


static func _rect_arr(r: Rect2i) -> Array:
	return [r.position.x, r.position.y, r.size.x, r.size.y]


## The region to read: args.rect if given, else the used rect (capped at MAX_REGION).
## Returns a Rect2i or an error dictionary.
static func _region(layer: TileMapLayer, args: Dictionary) -> Variant:
	var r: Variant = args.get("rect")
	if r is Array:
		if r.size() != 4 or int(r[2]) <= 0 or int(r[3]) <= 0:
			return Common.err("bad-rect", "rect must be x,y,w,h with w, h > 0")
		return Rect2i(int(r[0]), int(r[1]), int(r[2]), int(r[3]))
	var used := layer.get_used_rect()
	if used.size.x > MAX_REGION or used.size.y > MAX_REGION:
		return Common.err("region-too-large", "used rect %s is larger than %dx%d cells; pass --rect x,y,w,h" % [",".join(_rect_arr(used).map(str)), MAX_REGION, MAX_REGION])
	return used


static func _coords(v: Variant) -> Variant:
	if not v is Array or v.size() != 2:
		return Common.err("bad-cell", "cell must be x,y")
	return Vector2i(int(v[0]), int(v[1]))


## Collision coverage of a tile as "full" / "partial" / "none", by sampling its polygons
## (physics layer 0) over the tile area. `cache` is keyed by (source, atlas, alt).
static func _solidity(layer: TileMapLayer, cell: Vector2i, cache: Dictionary) -> String:
	var source := layer.get_cell_source_id(cell)
	if source < 0:
		return "none"
	var key := [source, layer.get_cell_atlas_coords(cell), layer.get_cell_alternative_tile(cell)]
	if cache.has(key):
		return cache[key]
	var data := layer.get_cell_tile_data(cell)
	var result := "none"
	if data and layer.tile_set.get_physics_layers_count() > 0 and data.get_collision_polygons_count(0) > 0:
		var polygons := []
		for i in data.get_collision_polygons_count(0):
			polygons.append(data.get_collision_polygon_points(0, i))
		var size := layer.tile_set.tile_size
		var n := 0
		var covered := 0
		for j in size.y * SUBSAMPLE:
			for i in size.x * SUBSAMPLE:
				var p := Vector2((i + 0.5) / SUBSAMPLE - size.x / 2.0, (j + 0.5) / SUBSAMPLE - size.y / 2.0)
				n += 1
				for poly in polygons:
					if Geometry2D.is_point_in_polygon(p, poly):
						covered += 1
						break
		result = "full" if covered == n else ("partial" if covered > 0 else "none")
	cache[key] = result
	return result


## The tile's terrain as "<set>:<n>", or "none". For match-corners tiles that are only
## partly terrain (centre terrain -1), <n> is the terrain its corner bits name.
static func _terrain(data: TileData) -> String:
	if data == null or data.terrain_set < 0:
		return "none"
	if data.terrain >= 0:
		return "%d:%d" % [data.terrain_set, data.terrain]
	for c in CORNERS:
		var t := data.get_terrain_peering_bit(c)
		if t >= 0:
			return "%d:%d" % [data.terrain_set, t]
	return "none"


static func _corner_bits(data: TileData) -> Array:
	var out := []
	for c in CORNERS:
		out.append(data.get_terrain_peering_bit(c) if data and data.terrain_set >= 0 else -1)
	return out


static func _px(layer: TileMapLayer, cell: Vector2i) -> Array:
	var p := layer.map_to_local(cell)
	return [p.x, p.y]


## One cell's full description (empty cells have source -1).
static func _describe(layer: TileMapLayer, cell: Vector2i, cache: Dictionary) -> Dictionary:
	var source := layer.get_cell_source_id(cell)
	var atlas := layer.get_cell_atlas_coords(cell)
	var data := layer.get_cell_tile_data(cell) if source >= 0 else null
	return {
		"cell": [cell.x, cell.y],
		"source": source,
		"atlas": [atlas.x, atlas.y],
		"alt": layer.get_cell_alternative_tile(cell),
		"px": _px(layer, cell),
		"solid": _solidity(layer, cell, cache),
		"terrain": _terrain(data),
		"corners": _corner_bits(data),
	}


static func _cells_in(layer: TileMapLayer, region: Rect2i) -> Array:
	var cells := []
	for c in layer.get_used_cells():
		if region.has_point(c):
			cells.append(c)
	cells.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return a.y < b.y or (a.y == b.y and a.x < b.x))
	return cells


## Every placed cell as {Vector2i: [source, atlas, alt]}.
static func _snapshot(layer: TileMapLayer) -> Dictionary:
	var snap := {}
	for c in layer.get_used_cells():
		snap[c] = [layer.get_cell_source_id(c), layer.get_cell_atlas_coords(c), layer.get_cell_alternative_tile(c)]
	return snap


static func _changed(before: Dictionary, after: Dictionary) -> int:
	var n := 0
	for c in before:
		if not after.has(c) or after[c] != before[c]:
			n += 1
	for c in after:
		if not before.has(c):
			n += 1
	return n


# --- reads --------------------------------------------------------------------


static func _info(layer: TileMapLayer) -> Dictionary:
	var size := layer.tile_set.tile_size
	return Common.ok({
		"cells": layer.get_used_cells().size(),
		"rect": _rect_arr(layer.get_used_rect()),
		"tile_size": [size.x, size.y],
		"tileset": layer.tile_set.resource_path,
	})


static func _dump(layer: TileMapLayer, args: Dictionary) -> Dictionary:
	var region: Variant = _region(layer, args)
	if region is Dictionary:
		return region
	var cache := {}
	var cells := []
	for c in _cells_in(layer, region):
		cells.append(_describe(layer, c, cache))
	return Common.ok({"rect": _rect_arr(region), "cells": cells})


static func _solid(layer: TileMapLayer, args: Dictionary) -> Dictionary:
	var region: Variant = _region(layer, args)
	if region is Dictionary:
		return region
	var cache := {}
	var cells := []
	for c in _cells_in(layer, region):
		cells.append({"cell": [c.x, c.y], "solid": _solidity(layer, c, cache)})
	return Common.ok({"rect": _rect_arr(region), "cells": cells})


static func _cell(layer: TileMapLayer, args: Dictionary) -> Dictionary:
	var c: Variant = _coords(args.get("cell"))
	if c is Dictionary:
		return c
	return Common.ok(_describe(layer, c, {}))


# --- writes -------------------------------------------------------------------


static func _set_tile(scene: PackedScene, root: Node, layer: TileMapLayer, args: Dictionary) -> Dictionary:
	var c: Variant = _coords(args.get("cell"))
	if c is Dictionary:
		return c
	var source := int(args.get("source", -1))
	var atlas_arr: Array = args.get("atlas", [0, 0])
	var atlas := Vector2i(int(atlas_arr[0]), int(atlas_arr[1]))
	var alt := int(args.get("alt", 0))
	var ts := layer.tile_set
	if not ts.has_source(source):
		return Common.err("unknown-source", "%s has no source %d" % [ts.resource_path, source])
	var src := ts.get_source(source)
	if not src.has_tile(atlas) or not src.has_alternative_tile(atlas, alt):
		return Common.err("unknown-tile", "source %d has no tile %d,%d alt %d" % [source, atlas.x, atlas.y, alt])
	layer.set_cell(c, source, atlas, alt)
	var bad := Scene._save(scene, root)
	if not bad.is_empty():
		return bad
	return Common.ok({"set": 1, "cell": _describe(layer, c, {})})


static func _erase(scene: PackedScene, root: Node, layer: TileMapLayer, args: Dictionary) -> Dictionary:
	if not args.get("rect") is Array:
		return Common.err("bad-rect", "erase needs a rect")
	var region: Variant = _region(layer, args)
	if region is Dictionary:
		return region
	var cells := _cells_in(layer, region)
	for c in cells:
		layer.erase_cell(c)
	if not cells.is_empty():
		var bad := Scene._save(scene, root)
		if not bad.is_empty():
			return bad
	return Common.ok({"erased": cells.size()})


static func _paint(scene: PackedScene, root: Node, layer: TileMapLayer, args: Dictionary) -> Dictionary:
	var ts := layer.tile_set
	var terrain_set := int(args.get("terrain_set", -1))
	var terrain := int(args.get("terrain", -1))
	if terrain_set < 0 or terrain_set >= ts.get_terrain_sets_count():
		return Common.err("unknown-terrain-set", "%s has no terrain set %d" % [ts.resource_path, terrain_set])
	if terrain < 0 or terrain >= ts.get_terrains_count(terrain_set):
		return Common.err("unknown-terrain", "terrain set %d has no terrain %d" % [terrain_set, terrain])
	var cells: Array[Vector2i] = []
	var r: Variant = args.get("rect")
	if r is Array:
		var region: Variant = _region(layer, args)
		if region is Dictionary:
			return region
		for y in range(region.position.y, region.end.y):
			for x in range(region.position.x, region.end.x):
				cells.append(Vector2i(x, y))
	else:
		for v in args.get("cells", []):
			var c: Variant = _coords(v)
			if c is Dictionary:
				return c
			if not c in cells:
				cells.append(c)
	if cells.is_empty():
		return Common.err("no-cells", "paint needs a rect or cells")
	var before := _snapshot(layer)
	# Terrain -1 removes the terrain from these cells; the solver re-fits the neighbours.
	layer.set_cells_terrain_connect(cells, terrain_set, -1 if args.get("erase", false) else terrain)
	var changed := _changed(before, _snapshot(layer))
	if changed > 0:
		var bad := Scene._save(scene, root)
		if not bad.is_empty():
			return bad
	return Common.ok({"painted": cells.size(), "changed": changed})
