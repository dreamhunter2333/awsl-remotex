import json
import sys
import tkinter as tk
from pathlib import Path

protocol = sys.argv[1]
output = Path(f"/tmp/{protocol}-pointer.json")
state = {"presses": 0, "releases": 0, "clicks": 0, "doubles": 0, "dropped": False,
         "middle": 0, "right": 0, "up": 0, "down": 0}
root = tk.Tk()
root.overrideredirect(True)
root.geometry("960x600+0+0")
canvas = tk.Canvas(root, bg="#f7f8fb", highlightthickness=0, cursor="left_ptr")
canvas.pack(fill="both", expand=True)
ink, blue, green = "#17253b", "#2459c7", "#08775f"


def save():
    temp = output.with_suffix(".tmp")
    temp.write_text(json.dumps(state))
    temp.replace(output)


def label(x, y, text, size=12, color=ink, anchor="w"):
    return canvas.create_text(x, y, text=text, font=("DejaVu Sans", size, "bold"),
                              fill=color, anchor=anchor)


canvas.create_rectangle(0, 0, 960, 72, fill=ink, outline="")
label(36, 36, "RemoteX    /    " + protocol.upper(), 17, "white")
position = label(922, 36, "", 13, "white", "e")
label(40, 120, "01    Pointer", 16)
button = canvas.create_rectangle(40, 163, 328, 231, fill=blue, outline="")
caption = label(184, 197, "Activate", 14, "white", "center")
events = label(370, 174, "")
buttons = label(370, 218, "")
label(40, 292, "02    Drag and drop", 16)
canvas.create_rectangle(40, 328, 920, 474, fill="white", outline="#cad4e3")
canvas.create_line(210, 420, 736, 420, width=3, dash=(7, 6), fill="#aabbd4", arrow="last")
target = canvas.create_oval(762, 372, 858, 468, width=3, outline=blue, dash=(6, 4))
label(150, 351, "Start", anchor="center")
result = label(810, 351, "Drop here", color=blue, anchor="center")
puck = canvas.create_oval(116, 386, 184, 454, fill="#fe9049", outline="#cd5921", width=2)
label(40, 534, "03    Keys", 16)
entry = tk.Entry(root, font=("DejaVu Sans", 14), fg=ink, relief="flat", highlightthickness=1)
canvas.create_window(200, 534, window=entry, anchor="w", width=260, height=46)
last_key = label(490, 534, "", color=green)
canvas.create_rectangle(680, 502, 920, 570, fill="white", outline="#cad4e3")
label(700, 534, "Cursor test", color=blue)


bits = Path(f"/tmp/{protocol}.xbm")
bits.write_text("""#define blank_width 16
#define blank_height 16
#define blank_x_hot 0
#define blank_y_hot 0
static unsigned char blank_bits[] = {
""" + ", ".join(["0x00"] * 32) + "};\n")
blank = f"@{bits} {bits} black white"


def update(event):
    x, y = event.x, event.y
    state.update(x=x, y=y)
    over = 40 <= x <= 328 and 163 <= y <= 231
    hidden = 680 <= x <= 920 and 502 <= y <= 570
    canvas.config(cursor=blank if hidden else "hand2" if over else "left_ptr")
    canvas.itemconfigure(position, text=f"X  {x:03}     Y  {y:03}")
    if event.type == tk.EventType.ButtonPress:
        state["presses"] += 1
        state["start"] = [x, y]
    if event.type == tk.EventType.ButtonRelease:
        state["releases"] += 1
        if over and state.get("start") == [x, y]:
            state["clicks"] += 1
            entry.focus_force()
        if state.get("drag") and (x - 810)**2 + (y - 420)**2 < 48**2:
            state["dropped"] = True
            canvas.itemconfigure(result, text="Dropped", fill=green)
            canvas.itemconfigure(target, outline=green)
    if event.type == tk.EventType.Motion and event.state & 256 and state.get("start") == [150, 420]:
        state["drag"] = [x, y]
        canvas.coords(puck, x-34, y-34, x+34, y+34)
    canvas.itemconfigure(button, fill=green if state["clicks"] else "#123d9c" if over else blue)
    canvas.itemconfigure(caption, text="Activated" if state["clicks"] else "Activate")
    canvas.itemconfigure(events, text=f"Press   {state['presses']}      Release   {state['releases']}      Click   {state['clicks']}      Double   {state['doubles']}")
    save()


def double_click(event):
    state["doubles"] += 1
    update(event)


def extra_button(event):
    state[{2: "middle", 3: "right", 4: "up", 5: "down"}[event.num]] += 1
    canvas.itemconfigure(buttons, text=f"Right   {state['right']}       Middle   {state['middle']}       Up   {state['up']}       Down   {state['down']}")
    save()


def key(event):
    if event.keysym.startswith(("Control", "Shift")):
        return
    state.update(text=entry.get(), key=event.keysym)
    canvas.itemconfigure(last_key, text="Ctrl+K" if event.keysym == "k" and event.state & 4 else event.keysym)
    save()


def clear(event):
    entry.delete(0, "end")
    state["shortcut"] = "Ctrl+K"
    return "break"


def open_window(event):
    window = tk.Toplevel(root)
    window.title("RemoteX window drag")
    window.geometry("340x180+120+100")
    position = tk.Label(window, bg=ink, fg="white", font=("DejaVu Sans", 16))
    position.pack(fill="both", expand=True)

    def report(event):
        if event.widget != window:
            return
        x, y = window.winfo_rootx(), window.winfo_rooty()
        position.config(text=f"X  {x}     Y  {y}")
        state.update(windowOpen=True, windowX=x, windowY=y)
        save()

    def close():
        window.destroy()
        state["windowOpen"] = False
        save()

    window.bind("<Configure>", report)
    window.protocol("WM_DELETE_WINDOW", close)


root.bind("<F8>", open_window)
for sequence in ("<Motion>", "<ButtonPress-1>", "<ButtonRelease-1>"):
    canvas.bind(sequence, update)
canvas.bind("<Double-Button-1>", double_click)
for number in (2, 3, 4, 5):
    canvas.bind(f"<ButtonPress-{number}>", extra_button)
entry.bind("<KeyRelease>", key)
entry.bind("<Control-k>", clear)
root.update()
entry.focus_force()
save()
root.mainloop()
