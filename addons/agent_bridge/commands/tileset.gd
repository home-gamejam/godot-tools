@tool
extends RefCounted
## `tileset.*` commands: read a TileSet atlas source's layout, and write tile collision
## polygons and terrain peering bits (used by `gdctl tileset`).
##
## The CLI derives the polygons and corner bits from the atlas texture's alpha (via
## agentsprite); this side only reports the atlas layout and applies what it is given.

const Common := preload("res://addons/agent_bridge/commands/common.gd")

const CORNERS := [
	TileSet.CELL_NEIGHBOR_TOP_LEFT_CORNER,
	TileSet.CELL_NEIGHBOR_TOP_RIGHT_CORNER,
	TileSet.CELL_NEIGHBOR_BOTTOM_LEFT_CORNER,
	TileSet.CELL_NEIGHBOR_BOTTOM_RIGHT_CORNER,
]
const MODE_NAMES := {
	TileSet.TERRAIN_MODE_MATCH_CORNERS_AND_SIDES: "match_corners_and_sides",
	TileSet.TERRAIN_MODE_MATCH_CORNERS: "match_corners",
	TileSet.TERRAIN_MODE_MATCH_SIDES: "match_sides",
}


static func run(command: String, args: Dictionary) -> Dictionary:
	var path := Common.res_path(str(args.get("tileset", "")))
	if not ResourceLoader.exists(path):
		return Common.err("unknown-resource", "no tileset at %s" % path)
	var tileset := load(path) as TileSet
	if tileset == null:
		return Common.err("unknown-resource", "%s is not a TileSet" % path)
	var found: Variant = _source(tileset, int(args.get("source", -1)))
	if found is Dictionary:
		return found
	var source: TileSetAtlasSource = found
	match command:
		"info":
			return _info(tileset, source)
		"collision":
			return _collision(tileset, source, args)
		"terrain":
			return _terrain(tileset, source, args)
	return Common.err("unknown-command", "tileset %s" % command)


## The atlas source with `id`, or the only/first atlas source when id is -1.
static func _source(tileset: TileSet, id: int) -> Variant:
	if id >= 0:
		if not tileset.has_source(id) or not tileset.get_source(id) is TileSetAtlasSource:
			return Common.err("unknown-source", "no atlas source %d in %s" % [id, tileset.resource_path])
		return tileset.get_source(id)
	for i in tileset.get_source_count():
		var s := tileset.get_source(tileset.get_source_id(i))
		if s is TileSetAtlasSource:
			return s
	return Common.err("unknown-source", "%s has no atlas source" % tileset.resource_path)


static func _source_id(tileset: TileSet, source: TileSetAtlasSource) -> int:
	for i in tileset.get_source_count():
		var id := tileset.get_source_id(i)
		if tileset.get_source(id) == source:
			return id
	return -1


static func _info(tileset: TileSet, source: TileSetAtlasSource) -> Dictionary:
	var tiles := []
	for i in source.get_tiles_count():
		var coords := source.get_tile_id(i)
		var r := source.get_tile_texture_region(coords)
		tiles.append({"coords": [coords.x, coords.y], "region": [r.position.x, r.position.y, r.size.x, r.size.y]})
	var terrain_sets := []
	for t in tileset.get_terrain_sets_count():
		terrain_sets.append({
			"mode": MODE_NAMES.get(tileset.get_terrain_set_mode(t), "unknown"),
			"terrains": tileset.get_terrains_count(t),
		})
	return Common.ok({
		"source": _source_id(tileset, source),
		"texture": source.texture.resource_path if source.texture else "",
		"tiles": tiles,
		"physics_layers": tileset.get_physics_layers_count(),
		"terrain_sets": terrain_sets,
	})


static func _tile_data(source: TileSetAtlasSource, coords_arr: Variant) -> Variant:
	if not coords_arr is Array or coords_arr.size() != 2:
		return Common.err("bad-request", "tile coords must be [x, y]")
	var coords := Vector2i(int(coords_arr[0]), int(coords_arr[1]))
	if not source.has_tile(coords):
		return Common.err("unknown-tile", "no tile %d:%d" % [coords.x, coords.y])
	return source.get_tile_data(coords, 0)


static func _save(tileset: TileSet) -> Dictionary:
	var e := ResourceSaver.save(tileset, tileset.resource_path)
	if e != OK:
		return Common.err("save-failed", "save %s failed: %s" % [tileset.resource_path, error_string(e)])
	return {}


static func _collision(tileset: TileSet, source: TileSetAtlasSource, args: Dictionary) -> Dictionary:
	var layer := int(args.get("layer", 0))
	if layer < 0 or layer >= tileset.get_physics_layers_count():
		return Common.err("unknown-layer", "%s has no physics layer %d (has %d)" % [tileset.resource_path, layer, tileset.get_physics_layers_count()])
	var datas := []
	for t in args.get("tiles", []):
		var found: Variant = _tile_data(source, t.get("coords"))
		if found is Dictionary:
			return found
		datas.append([found, t])
	var out := []
	for pair in datas:
		var data: TileData = pair[0]
		var polygons: Array = pair[1].get("polygons", [])
		data.set_collision_polygons_count(layer, polygons.size())
		for i in polygons.size():
			var pts := PackedVector2Array()
			var flat: Array = polygons[i]
			for j in range(0, flat.size() - 1, 2):
				pts.append(Vector2(flat[j], flat[j + 1]))
			data.set_collision_polygon_points(layer, i, pts)
		# Read back what the TileData now holds.
		var back := []
		for i in data.get_collision_polygons_count(layer):
			var flat := []
			for p in data.get_collision_polygon_points(layer, i):
				flat.append_array([p.x, p.y])
			back.append(flat)
		out.append({"coords": pair[1].get("coords"), "polygons": back})
	var bad := _save(tileset)
	if not bad.is_empty():
		return bad
	return Common.ok({"layer": layer, "tiles": out})


static func _terrain(tileset: TileSet, source: TileSetAtlasSource, args: Dictionary) -> Dictionary:
	var ts := int(args.get("terrain_set", 0))
	var terrain := int(args.get("terrain", 0))
	if ts < 0 or ts >= tileset.get_terrain_sets_count():
		return Common.err("unknown-terrain-set", "%s has no terrain set %d" % [tileset.resource_path, ts])
	if tileset.get_terrain_set_mode(ts) != TileSet.TERRAIN_MODE_MATCH_CORNERS:
		return Common.err("unsupported-terrain-mode", "terrain set %d is %s; only match_corners is supported" % [ts, MODE_NAMES.get(tileset.get_terrain_set_mode(ts), "unknown")])
	if terrain < 0 or terrain >= tileset.get_terrains_count(ts):
		return Common.err("unknown-terrain", "terrain set %d has no terrain %d" % [ts, terrain])
	var datas := []
	for t in args.get("tiles", []):
		var found: Variant = _tile_data(source, t.get("coords"))
		if found is Dictionary:
			return found
		datas.append([found, t])
	var out := []
	for pair in datas:
		var data: TileData = pair[0]
		var corners: Array = pair[1].get("corners", [false, false, false, false])
		var any := corners.any(func(c: bool) -> bool: return c)
		if any:
			data.terrain_set = ts
		elif data.terrain_set != ts:
			# No opaque quadrant and not in this terrain set: leave it alone.
			out.append({"coords": pair[1].get("coords"), "corners": [false, false, false, false], "terrain": data.terrain})
			continue
		data.terrain = terrain if corners.all(func(c: bool) -> bool: return c) else -1
		for i in CORNERS.size():
			data.set_terrain_peering_bit(CORNERS[i], terrain if corners[i] else -1)
		var back := []
		for c in CORNERS:
			back.append(data.get_terrain_peering_bit(c) == terrain)
		out.append({"coords": pair[1].get("coords"), "corners": back, "terrain": data.terrain})
	var bad := _save(tileset)
	if not bad.is_empty():
		return bad
	return Common.ok({"terrain_set": ts, "terrain": terrain, "tiles": out})
