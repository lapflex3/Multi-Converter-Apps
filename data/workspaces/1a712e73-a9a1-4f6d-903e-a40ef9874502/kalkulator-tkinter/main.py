import tkinter as tk
from tkinter import messagebox

def kira(op):
    try:
        a = float(entry_a.get())
        b = float(entry_b.get())
        if op == "+":
            hasil = a + b
        elif op == "-":
            hasil = a - b
        elif op == "*":
            hasil = a * b
        else:
            hasil = a / b if b != 0 else 0
        lbl_hasil.config(text=f"Keputusan: {hasil:.2f}")
    except ValueError:
        messagebox.showerror("Ralat", "Sila masukkan nombor yang sah.")

root = tk.Tk()
root.title("Kalkulator Desktop")
root.geometry("320x220")

entry_a = tk.Entry(root)
entry_a.pack(pady=6)
entry_b = tk.Entry(root)
entry_b.pack(pady=6)

frame = tk.Frame(root)
frame.pack(pady=6)
for sim in ("+", "-", "*", "/"):
    tk.Button(frame, text=sim, width=4, command=lambda s=sim: kira(s)).pack(side="left", padx=4)

lbl_hasil = tk.Label(root, text="Keputusan: -")
lbl_hasil.pack(pady=10)
root.mainloop()
