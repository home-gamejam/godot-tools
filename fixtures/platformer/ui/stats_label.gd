extends Label
## Shows the run's counters from the `Stats` autoload.


func _process(_delta: float) -> void:
	text = "Hits %d" % Stats.hits_taken
