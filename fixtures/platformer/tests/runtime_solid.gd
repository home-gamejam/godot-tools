extends Node2D
## A scene whose collision is partly built at run time, for `gdcli run --solid`: `_ready`
## adds a StaticBody2D on the "gates" physics layer (a 2x2-cell block and a sliver of
## one cell) and an Area2D on the same layer, which doesn't block. `tilemap solid` sees
## only the TileMapLayer's tiles.

const CELL := 16.0


func _ready() -> void:
	var gates := 1 << 4  # layer 5, "gates"
	var gate := StaticBody2D.new()
	gate.name = "Gate"
	gate.collision_layer = gates
	gate.collision_mask = 0
	_add_rect(gate, Rect2(2 * CELL, 1 * CELL, 2 * CELL, 2 * CELL))  # cells (2..3, 1..2)
	_add_rect(gate, Rect2(5 * CELL, 1 * CELL, CELL / 2, CELL))  # left half of cell (5, 1)
	add_child(gate)

	var area := Area2D.new()
	area.name = "Sensor"
	area.collision_layer = gates
	area.collision_mask = 0
	_add_rect(area, Rect2(6 * CELL, 1 * CELL, CELL, CELL))  # cell (6, 1)
	add_child(area)


func _add_rect(body: CollisionObject2D, rect: Rect2) -> void:
	var shape := CollisionShape2D.new()
	var box := RectangleShape2D.new()
	box.size = rect.size
	shape.shape = box
	shape.position = rect.get_center()
	body.add_child(shape)
