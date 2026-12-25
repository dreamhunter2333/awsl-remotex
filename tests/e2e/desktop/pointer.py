import json
import sys
import tkinter as tk
from pathlib import Path

protocol = sys.argv[1]
output = Path(f"/tmp/{protocol}-pointer.json")
state = {"presses": 0, "releases": 0, "clicks": 0, "dropped": False}
root = tk.Tk()
root.overrideredirect(True)
root.geometry("960x600+0+0")
canvas = tk.Canvas(root, bg="#f7f8fb", highlightthickness=0, cursor="left_ptr")
canvas.pack(fill="both", expand=True)
ink, blue, green = "#17253b", "#2459c7", "#08775f"


def label(x, y, text, size=12, color=ink, anchor="w"):
    return canvas.create_text(x, y, text=text, font=("DejaVu Sans", size, "bold"),
                              fill=color, anchor=anchor)


canvas.create_rectangle(0, 0, 960, 76, fill=ink, outline="")
label(36, 38, "RemoteX    /    " + protocol.upper(), 17, "white")
position = label(922, 38, "", 13, "white", "e")
label(40, 128, "01    Button", 16)
button = canvas.create_rectangle(40, 163, 328, 231, fill=blue, outline="")
caption = label(167, 197, "Activate", 14, "white", "center")
events = label(370, 197, "")
label(40, 298, "02    Drag and drop", 16)
canvas.create_rectangle(40, 334, 920, 552, fill="white", outline="#cad4e3")
canvas.create_line(210, 420, 736, 420, width=3, dash=(7, 6), fill="#aabbd4", arrow="last")
target = canvas.create_oval(762, 372, 858, 468, width=3, outline=blue, dash=(6, 4))
label(150, 503, "Start", anchor="center")
result = label(810, 503, "Drop here", color=blue, anchor="center")
puck = canvas.create_oval(116, 386, 184, 454, fill="#fe9049", outline="#cd5921", width=2)


def update(event):
    x, y = event.x, event.y
    state.update(x=x, y=y)
    over = 40 <= x <= 328 and 163 <= y <= 231
    canvas.config(cursor="hand2" if over else "left_ptr")
    canvas.itemconfigure(position, text=f"X  {x:03}     Y  {y:03}")
    if event.type == tk.EventType.ButtonPress:
        state["presses"] += 1
        state["start"] = [x, y]
    if event.type == tk.EventType.ButtonRelease:
        state["releases"] += 1
        if over and state.get("start") == [x, y]:
            state["clicks"] += 1
        if state.get("drag") and (x - 810)**2 + (y - 420)**2 < 48**2:
            state["dropped"] = True
            canvas.itemconfigure(result, text="Dropped", fill=green)
            canvas.itemconfigure(target, outline=green)
    if event.type == tk.EventType.Motion and event.state & 256 and state.get("start") == [150, 420]:
        state["drag"] = [x, y]
        canvas.coords(puck, x-34, y-34, x+34, y+34)
    canvas.itemconfigure(button, fill=green if state["clicks"] else "#123d9c" if over else blue)
    canvas.itemconfigure(caption, text="Activated" if state["clicks"] else "Activate")
    canvas.itemconfigure(events, text=f"Press   {state['presses']}        Release   {state['releases']}        Click   {state['clicks']}")
    temp = output.with_suffix(".tmp")
    temp.write_text(json.dumps(state))
    temp.replace(output)


for sequence in ("<Motion>", "<ButtonPress-1>", "<ButtonRelease-1>"):
    canvas.bind(sequence, update)
root.update()
output.write_text(json.dumps(state))
root.mainloop()
