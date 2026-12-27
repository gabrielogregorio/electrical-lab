# Accessibility

The target is WCAG 2.1 AA. The E2E suite runs axe on the circuit screen, its dialogs, every view of the house and the side panels, and fails on any violation.

## What works

- Every button, field and menu can be reached and used with the keyboard, with a visible focus.
- Shortcuts are listed on the screen and never fire while a field is being typed in.
- Dialogs close with Esc and return the focus to the button that opened them.
- Wires and problems are told by letters and text, not only by colour.
- The page declares its language, English or Brazilian Portuguese, and the selector is on the top bar.
- The page fits from 320 px without scrolling sideways.

## What does not work yet

- Drawing walls, placing parts and pulling wires need a mouse or a finger. The electrical connections of a point can also be changed in its side panel.
- The schematic, the plan and the 3D views have no description for screen readers beyond their names.

Report a barrier by opening an issue.
