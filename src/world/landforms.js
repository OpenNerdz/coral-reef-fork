// Loads every planner that cuts into or builds on the islands' ground (carve.js), in the order they claim it:
// fresh water first (it follows the valleys and cannot move), then caves and landmarks, which keep clear of it.
// main.js imports this before anything else of the world, so no height is asked for before the ground is whole.
import './streams-plan.js';
import './caves-plan.js';
import './landmarks-plan.js';
