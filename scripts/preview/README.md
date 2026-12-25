# The page preview

`npm run preview [name]` renders every state of the sidebar and the tab with the real markup and stylesheets, shoots each one, and checks its layout and contrast. The optional argument keeps the states whose name contains it.

Run it before you call a UI change done:

1. Run it, and look at the shots in `.preview/` of every state the change touches.
2. Fix or explain each problem it prints.
3. Delete `.preview/`.

A new page state goes in `pages.ts`; `tests/pages.test.ts` keeps the states in step with `ui/view.ts`.

## The browser

One Chromium, driven by Playwright core, takes the shots. The script uses the first of these it finds:

1. the one `PREVIEW_CHROME` names
2. Playwright's headless shell
3. `chromium` or Chrome on `PATH`

## Reading the output

Each shot's path is printed with that page's problems indented below it: layout first, then contrast. The last line counts the shots and those with layout or contrast problems. The exit status is 1 when there is any.

## Themes

States whose name ends in `-light` use Orca's light theme variables, the others its dark theme (`THEME` in `pages.ts`). Both are checked the same way.

## Layout

`layout.ts` reports:

- the page or an element scrolling sideways
- an element reaching past the window's left or right edge
- a vertical scroller whose content sits unevenly between its left edge and its scrollbar

Elements that scroll sideways by design are listed with their reason in `SIDEWAYS_SCROLLERS` and left out.

## Text contrast

axe-core's `color-contrast` rule checks text against WCAG AA: 4.5:1, or 3:1 for large text. A failing element prints its ratio, the ratio it needs, its colours and its font.

Text axe cannot measure prints `needs review` with axe's reason. Settle each one: make the text measurable, or list it with its reason in `contrast.ts`.

| List | For |
|---|---|
| `CONTRAST_BY_DESIGN` | Text whose contrast was checked by hand |
| `COVERS` | Elements that lie over text on purpose, such as the sidebar's sticky header and the open send menu |

## Marks and placeholders

axe does not check non-text contrast (WCAG 1.4.11) or placeholders, so `contrast.ts` measures them. Each needs 3:1 against what it sits on, and a failing one prints its ratio and colours:

| Printed as | What it is |
|---|---|
| `icon contrast` | An icon |
| `status contrast` | A status icon or dot, or the dot on the sort and filter button |
| `switch contrast` | A switch's knob against its track |
| `border contrast` | The dashed border of a card whose move is being saved |
| `pressed contrast` | The ring of a pressed toggle in the sort and filter panel, or of a segmented control's picked option; also a picked option with no ring |
| `ring contrast` | The focus ring |
| `placeholder contrast` | A placeholder against its field |

Placeholders are the one text allowed below 4.5:1, so that they do not read as typed text.

## What is not measured

- Marks listed with their reason in `MARKS_BY_DESIGN`.
- Text field borders. Each field is known by its label, placeholder, icon or button, so its border is decoration under WCAG 1.4.11.
- Disabled controls, which WCAG exempts.
