@tool
extends RefCounted
## `tileset.*` commands: read a TileSet atlas source's layout, and write tile collision
## polygons and terrain peering bits (used by `gdcli tileset`); `read` / `write` a whole
## atlas source as a tile table (`gdcli tileset build`).
##
## The CLI derives polygons and corner bits from the atlas texture's alpha, and parses tile
## tables; this side only reports what the TileSet holds and applies what it is given.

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
	if command == "write":
		return _write(args)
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
		"read":
			return _read(tileset, source)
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


const TYPE_NAMES := {TYPE_STRING: "string", TYPE_INT: "int", TYPE_FLOAT: "float", TYPE_BOOL: "bool"}
const TYPES := {"string": TYPE_STRING, "int": TYPE_INT, "float": TYPE_FLOAT, "bool": TYPE_BOOL}


static func _pair(v: Variant) -> Array:
	return [v.x, v.y]


## The atlas source as a tile table (tile_table.ts `TileTable`), plus its source id.
static func _read(tileset: TileSet, source: TileSetAtlasSource) -> Dictionary:
	var physics := []
	for i in tileset.get_physics_layers_count():
		physics.append({"name": str(i), "layer": tileset.get_physics_layer_collision_layer(i), "mask": tileset.get_physics_layer_collision_mask(i)})
	var data := []
	for i in tileset.get_custom_data_layers_count():
		data.append({"name": tileset.get_custom_data_layer_name(i), "type": TYPE_NAMES.get(tileset.get_custom_data_layer_type(i), type_string(tileset.get_custom_data_layer_type(i)))})
	var tiles := []
	for i in source.get_tiles_count():
		var coords := source.get_tile_id(i)
		var alts := []
		for a in source.get_alternative_tiles_count(coords):
			var id := source.get_alternative_tile_id(coords, a)
			var td := source.get_tile_data(coords, id)
			var values := {}
			for d in tileset.get_custom_data_layers_count():
				values[tileset.get_custom_data_layer_name(d)] = td.get_custom_data_by_layer_id(d)
			var polygons := []
			for layer in tileset.get_physics_layers_count():
				for p in td.get_collision_polygons_count(layer):
					var flat := []
					for v in td.get_collision_polygon_points(layer, p):
						flat.append_array([v.x, v.y])
					polygons.append({"layer": layer, "points": flat})
			alts.append({"id": id, "data": values, "sort": td.y_sort_origin, "origin": _pair(td.texture_origin), "polygons": polygons})
		alts.sort_custom(func(x: Dictionary, y: Dictionary) -> bool: return x.id < y.id)
		tiles.append({"coords": _pair(coords), "size": _pair(source.get_tile_size_in_atlas(coords)), "alternatives": alts})
	return Common.ok({
		"source": _source_id(tileset, source),
		"tileSize": _pair(tileset.tile_size),
		"texture": source.texture.resource_path if source.texture else "",
		"physics": physics,
		"data": data,
		"tiles": tiles,
	})


static func _typed(value: Variant, type: int) -> Variant:
	match type:
		TYPE_INT:
			return int(value)
		TYPE_FLOAT:
			return float(value)
		TYPE_BOOL:
			return bool(value)
	return str(value)


## Makes one atlas source match a tile table: its tiles (removing the others), texture and
## region size, and the TileSet's tile size, physics layers and custom data layers. Creates
## the TileSet (and the source, id 0) when missing.
static func _write(args: Dictionary) -> Dictionary:
	var path := Common.res_path(str(args.get("tileset", "")))
	if path.get_extension() != "tres":
		return Common.err("bad-request", "a TileSet path ends in .tres: %s" % path)
	var table: Dictionary = args.get("table", {})
	Common.reimport(args.get("reimport", []))
	var created := not ResourceLoader.exists(path)
	var tileset: TileSet
	if created:
		tileset = TileSet.new()
	else:
		tileset = load(path) as TileSet
		if tileset == null:
			return Common.err("unknown-resource", "%s is not a TileSet" % path)
	var tex_path := str(table.get("texture", ""))
	if not ResourceLoader.exists(tex_path):
		return Common.err("unknown-resource", "no texture at %s (is it imported?)" % tex_path)
	var tex := load(tex_path) as Texture2D
	if tex == null:
		return Common.err("unknown-resource", "%s is not a Texture2D" % tex_path)

	var ts: Array = table.get("tileSize", [16, 16])
	tileset.tile_size = Vector2i(int(ts[0]), int(ts[1]))
	# Physics and custom data layers: exactly the table's, by index.
	var physics: Array = table.get("physics", [])
	while tileset.get_physics_layers_count() > physics.size():
		tileset.remove_physics_layer(tileset.get_physics_layers_count() - 1)
	while tileset.get_physics_layers_count() < physics.size():
		tileset.add_physics_layer()
	for i in physics.size():
		tileset.set_physics_layer_collision_layer(i, int(physics[i].get("layer", 0)))
		tileset.set_physics_layer_collision_mask(i, int(physics[i].get("mask", 0)))
	var data: Array = table.get("data", [])
	while tileset.get_custom_data_layers_count() > data.size():
		tileset.remove_custom_data_layer(tileset.get_custom_data_layers_count() - 1)
	while tileset.get_custom_data_layers_count() < data.size():
		tileset.add_custom_data_layer()
	for i in data.size():
		tileset.set_custom_data_layer_name(i, str(data[i].get("name", "")))
		tileset.set_custom_data_layer_type(i, TYPES.get(str(data[i].get("type", "string")), TYPE_STRING))

	var source: TileSetAtlasSource
	var want_id := int(args.get("source", -1))
	if want_id >= 0 and tileset.has_source(want_id):
		source = tileset.get_source(want_id) as TileSetAtlasSource
		if source == null:
			return Common.err("unknown-source", "source %d of %s is not an atlas source" % [want_id, path])
	elif want_id < 0:
		for i in tileset.get_source_count():
			var s := tileset.get_source(tileset.get_source_id(i))
			if s is TileSetAtlasSource:
				source = s
				break
	if source == null:
		source = TileSetAtlasSource.new()
		tileset.add_source(source, want_id if want_id >= 0 else (0 if not tileset.has_source(0) else tileset.get_next_source_id()))
	source.texture = tex
	source.texture_region_size = tileset.tile_size
	source.margins = Vector2i.ZERO
	source.separation = Vector2i.ZERO

	# Tiles: drop those not in the table (or whose size changed), then create and fill.
	var want := {}
	for t in table.get("tiles", []):
		want[Vector2i(int(t.coords[0]), int(t.coords[1]))] = t
	var removed := []
	for i in range(source.get_tiles_count() - 1, -1, -1):
		var coords := source.get_tile_id(i)
		var t: Variant = want.get(coords)
		if t == null:
			removed.append(_pair(coords))
			source.remove_tile(coords)
		elif source.get_tile_size_in_atlas(coords) != Vector2i(int(t.size[0]), int(t.size[1])):
			source.remove_tile(coords)
	removed.reverse()
	var alternatives := 0
	for coords in want:
		var t: Dictionary = want[coords]
		var size := Vector2i(int(t.size[0]), int(t.size[1]))
		if not source.has_tile(coords):
			if not source.has_room_for_tile(coords, size, 1, Vector2i.ZERO, 1):
				return Common.err("no-room", "tile %d:%d (%dx%d) doesn't fit the texture or overlaps another tile" % [coords.x, coords.y, size.x, size.y])
			source.create_tile(coords, size)
		var alts: Array = t.get("alternatives", [])
		var keep := {}
		for a in alts:
			keep[int(a.id)] = true
		for i in range(source.get_alternative_tiles_count(coords) - 1, -1, -1):
			var id := source.get_alternative_tile_id(coords, i)
			if id != 0 and not keep.has(id):
				source.remove_alternative_tile(coords, id)
		for a in alts:
			var id := int(a.id)
			if not source.has_alternative_tile(coords, id):
				source.create_alternative_tile(coords, id)
			if id != 0:
				alternatives += 1
			var td := source.get_tile_data(coords, id)
			td.y_sort_origin = int(a.get("sort", 0))
			td.texture_origin = Vector2i(int(a.origin[0]), int(a.origin[1]))
			var values: Dictionary = a.get("data", {})
			for d in tileset.get_custom_data_layers_count():
				var name := tileset.get_custom_data_layer_name(d)
				if values.has(name):
					td.set_custom_data_by_layer_id(d, _typed(values[name], tileset.get_custom_data_layer_type(d)))
			var per_layer := {}
			for p in a.get("polygons", []):
				var layer := int(p.layer)
				if not per_layer.has(layer):
					per_layer[layer] = []
				var pts := PackedVector2Array()
				var flat: Array = p.points
				for j in range(0, flat.size() - 1, 2):
					pts.append(Vector2(flat[j], flat[j + 1]))
				per_layer[layer].append(pts)
			for layer in tileset.get_physics_layers_count():
				var polys: Array = per_layer.get(layer, [])
				td.set_collision_polygons_count(layer, polys.size())
				for j in polys.size():
					td.set_collision_polygon_points(layer, j, polys[j])

	var e := ResourceSaver.save(tileset, path)
	if e != OK:
		return Common.err("save-failed", "save %s failed: %s" % [path, error_string(e)])
	return Common.ok({
		"source": _source_id(tileset, source),
		"created": created,
		"tiles": want.size(),
		"alternatives": alternatives,
		"removed": removed,
	})
