# TapeTyper – design manual v1

Document version: v1.15 (2026-12-03).

The plan says what to build, where it goes, what it says and how it looks (section 12); for
what the plan does not state, the built app is the reference. This manual says how to
decide when a UI question comes up. It holds no layout, wording, colours or sizes. If it
conflicts with the plan, ask.

## Goal

Cover 80% of label printing with no friction. Everything explains itself.
An edge case goes in a menu or is left out. Simple means simple for an ordinary user,
not designed down to the least capable one: a hint that explains a feature once is enough.
It looks calm and polished, like something Apple would make: when in doubt, remove rather
than add.

## Rules

1. The label is the interface. Everything around it stays quiet. The only hard lines on
   screen are the label and its cut marks.
2. One signal per state. Do not stack several cues to say the same thing.
3. One place per function. A control appears once.
4. Scope is always visible. The sidebar (the plan's settings panel) means all labels; a
   control at a label means that label or its selection.
5. Core functions are visible. Rare ones live in a menu; what acts on one label lives in its
   right-click menu, which "Keys and about" points to. Nothing is reachable only by a
   shortcut. A harmless toggle may be an icon with a tooltip: trying it once explains it.
6. Destructive actions have no default button and can be undone.
7. Words say what will happen ("Print 4 new"). Errors say what is wrong and what to do.
   Technical detail sits behind an info icon.
8. Information the user needs never scrolls out of view.
9. One component per kind of control, reused everywhere it appears.

## Settled, do not reopen

Some of these break rules 2 and 3 on purpose.

- Sidebar, not a top bar. It holds every style option.
- Tape width shows in both the sidebar and the status bar.
- Printed labels are grey and have a check.
- The whole list scrolls sideways together.
- Dots is a visible, first-level control, shown as an icon.
- Export PNG stays visible, because it works without a printer.
- Clear is a menu with no default.
- Cut marks stay.
- Import has no button: the hint of the empty list explains it; the list menu, the
  right-click menu and a file drop hold it.
- Rarely changed settings go under "More options" in the sidebar. It is folded in at start
  and shows when anything inside differs from its default, so nothing changes out of sight.
- An error may use more than one cue (a label over 1 m). Errors must feel like errors.
- One fixed accent colour, never the system's. No theme or colour settings, and as few
  options as possible.
- The accent colour means "on" or "chosen": a chosen segment is in it, the default too
  (on trial). "Changed from the default" is said by bold text with a small dot of the
  accent.
- A control that would change nothing is disabled, its choice faintly visible, and its
  tooltip says when it takes effect (Align).
- The accent is a light colour. Text on it is dark. No text is drawn in it: a changed
  setting is bold text in the text colour with a small dot of the accent after it (no
  dark shade of the accent). Lines in it are drawn wide enough to see (focus rings 3 px; the
  3 px bar that marks the label with the caret), and the caret stays the text colour.
  Not final: the plan's section 12 lists what is still on trial.
- A row shows the whole tape width: the printed part on the tape's white edges. No tape
  colour, texture or other tape look.

## Before adding anything

- Does it serve the 80%?
- Is there already a place that does this?
- Would a first-time user understand it without help?

If any answer is no, it goes in a menu or is left out.

In a design review, flag a rule only when an ordinary user would really get stuck or be
misled.
