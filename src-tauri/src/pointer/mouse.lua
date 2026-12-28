-- The mouse on mpv's own window, told to Skrin (src/player/mpvMouse.ts).
--
-- Loaded by Skrin where mpv plays in a window of its own (Linux), so the
-- player's page, drawn over the video as a picture, can be pointed at,
-- clicked and dragged like the real page it is. A script because only a
-- script hears a button go down: an ordinary key binding on a mouse button
-- runs when it is released, too late for dragging the seek bar.
--
-- Every event is written to `user-data/kinema/mouse` as one line among the
-- last few — "seq kind x y ms", joined by ";" — because Skrin hears a
-- property's latest value, not every value it had: a click's press and
-- release can land between two readings, and both must arrive. Moves in a
-- row are kept as one, the latest, so the list holds many presses.

local KEEP = 16
local seq = 0
local lines = {}
-- A press mpv could not place is dropped, and so is its release.
local dropping = false

-- Whether mpv knows where the pointer is: it has heard a move since its
-- window opened. Until then it may not — a window opened under a still
-- pointer can be told of a click but not where, and mpv then says 0,0 and
-- that the pointer is over it (seen in a nested GNOME; 0,0 is the corner
-- Back sits in). A click then is not acted on; the first move puts it right.
local seen = false
mp.observe_property("vo-configured", "bool", function(_, open)
    if not open then seen = false end
end)

local function placed()
    return seen
end

local function report(kind)
    local pos = mp.get_property_native("mouse-pos") or {}
    seq = seq + 1
    local line = string.format("%d %s %d %d %d", seq, kind,
        math.floor(pos.x or 0), math.floor(pos.y or 0),
        math.floor(mp.get_time() * 1000))
    if kind == "move" and #lines > 0 and lines[#lines]:match("^%d+ move ") then
        lines[#lines] = line
    else
        lines[#lines + 1] = line
    end
    while #lines > KEEP do table.remove(lines, 1) end
    mp.set_property("user-data/kinema/mouse", table.concat(lines, ";"))
end

mp.add_forced_key_binding("MOUSE_MOVE", "kinema-mouse-move", function()
    seen = true
    report("move")
end)
mp.add_forced_key_binding("MOUSE_LEAVE", "kinema-mouse-leave", function()
    seen = false
    report("leave")
end)
mp.add_forced_key_binding("WHEEL_UP", "kinema-wheel-up", function()
    if placed() then report("wheel-up") end
end)
mp.add_forced_key_binding("WHEEL_DOWN", "kinema-wheel-down", function()
    if placed() then report("wheel-down") end
end)
mp.add_forced_key_binding("MBTN_LEFT", "kinema-mouse-left", function(e)
    if e.event == "down" then
        dropping = not placed()
        if not dropping then report("down") end
    elseif e.event == "up" then
        if not dropping then report("up") end
        dropping = false
    elseif e.event == "press" and placed() then
        -- Up and down could not be told apart: a whole click.
        report("down")
        report("up")
    end
end, { complex = true })

-- A game controller, for as long as this window is the one in front
-- (src/player/mpvPad.ts). mpv hears a pad whatever window is in front, and
-- Skrin's page hears it while its own is, so a press counts only with the
-- focus here; without an answer about the focus it does not count.
-- From the clock, so a script started again never repeats a number.
local pad_seq = os.time() * 1000
local pad_lines = {}
local held = {}

local function report_pad(control, state)
    pad_seq = pad_seq + 1
    pad_lines[#pad_lines + 1] = string.format("%d %s %s", pad_seq, control, state)
    while #pad_lines > KEEP do table.remove(pad_lines, 1) end
    mp.set_property("user-data/kinema/pad", table.concat(pad_lines, ";"))
end

local STICK = { UP = "up", DOWN = "down", LEFT = "left", RIGHT = "right" }
local PAD = {
    GAMEPAD_ACTION_DOWN = "a",
    GAMEPAD_ACTION_RIGHT = "b",
    GAMEPAD_ACTION_UP = "y",
    GAMEPAD_LEFT_SHOULDER = "lb",
    GAMEPAD_RIGHT_SHOULDER = "rb",
}
for name, control in pairs(STICK) do
    PAD["GAMEPAD_DPAD_" .. name] = control
    PAD["GAMEPAD_LEFT_STICK_" .. name] = control
end

-- A stick pushed aslant is one press, not two: mpv says one direction, lets it
-- go by itself and says the other, within the same push.
local ONE_PUSH = 0.25
local pushed, pushed_at = nil, 0
local function same_push(key)
    if not key:match("^GAMEPAD_LEFT_STICK_") then return false end
    local now = mp.get_time()
    if pushed ~= key and now - pushed_at < ONE_PUSH then return true end
    pushed, pushed_at = key, now
    return false
end

for key, control in pairs(PAD) do
    mp.add_forced_key_binding(key, "kinema-" .. key, function(e)
        if e.event == "down" or e.event == "press" then
            if mp.get_property_native("focused") ~= true or same_push(key) then return end
            held[key] = e.event == "down" or nil
            report_pad(control, "down")
            if e.event == "press" then report_pad(control, "up") end
        elseif e.event == "up" and held[key] then
            held[key] = nil
            report_pad(control, "up")
        end
    end, { complex = true })
end
