# Grade Calculator

A static, no-build grade calculator for AP Physics 12, AP Calculus, Advanced Functions and Data Management, plus any courses you add yourself. Open `index.html` in a browser.

- **Your mark** updates as you type, with the AP boost where it applies. It stays in view: in the sidebar on wide screens, in a bar at the bottom on phones.
- **Predictions**: add a prediction, or turn on Predicted from an entry's ⋯ menu, to see a what-if mark next to your real one. A prediction can be a score or just a percentage, for when you don't know the total yet.
- **What do I need?** works out the mark you need on the final exam (or any other part) to reach a target.
- Marks are saved in the browser's local storage. Use Export backup / Import backup in the footer to move them between devices.

## Files

- `calc.js`: all the grade math (`window.GradeCalc`).
- `app.js`: rendering, editing, saving, and the courses dialog.
- `defaults.js`: the starting assessments a first-time visitor gets for each built-in course.
- `styles.css`, `index.html`: the page.
