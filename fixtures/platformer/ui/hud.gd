extends CanvasLayer
## Shows the player's health.

@export var player: Player

@onready var _label: Label = $HealthLabel


func _ready() -> void:
	if player:
		player.health_changed.connect(_on_health_changed)
		_on_health_changed(player.health, player.max_health)


func _on_health_changed(current: int, max_health: int) -> void:
	_label.text = "HP %d/%d" % [current, max_health]
