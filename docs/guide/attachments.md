# Attachments

An **attachment** is a reusable file that **isn't a character** but that you keep
organized inside a project alongside its characters. Two kinds:

- a **Daz scene** (`.duf`) — a base figure, a prop, an outfit, a look you start from
- a **Houdini template** (`.hip`) — a ready-made skeleton or material + texture-baker
  setup that the [Utils drawer](houdini-utils.md#copy-a-texture-baker-setup-between-projects)
  copies from

Think of it as a labelled shelf plus a one-click "open this in Daz" button, not a
character generator — adding an attachment does **not** create or pre-fill a
character.

## Enable it

Attachments are off by default. Open **Settings → Project** (the tab only shows
inside a project window), turn on **Enable attachments** and Save — an
**Attachments** tab then appears beside Characters, and the "Add" panel gains a
**Character / Attachment** choice.

<p align="center">
  <img width="900" alt="Settings → Project → Enable attachments" src="screenshots/settings-attachments.png" />
  <br>
  <sub><em>Enable attachments in Settings → Project.</em></sub>
</p>

## Houdini templates

Pick **Houdini template** in the Add panel and choose (or drop) a `.hip`. Give it a
name and a description — "G9 skeleton, UE5 twist bones" — and it becomes a
one-click source in the [Utils drawer](./houdini-utils.md).

A Houdini template is **always linked, never copied**: moving a Houdini project
safely needs every reference to be relative *and* its `$JOB` to travel with it,
neither of which can be verified from here.

## Add an attachment

On the **Attachments** tab, press **Add** and fill in:

1. **Choose Daz scene…** — pick the `.duf`. The rest of the form appears once a
   scene is chosen, with a thumbnail preview.
2. **Name** — auto-filled from the file name; editable.
3. **Description** *(optional)*.
4. **Copy into the `.assets` folder** *(on by default)* — with an optional
   **Subfolder**, and **Delete the original after copying** to make it a move. Turn
   the copy switch **off** to **link in place**.

<p align="center">
  <img width="900" alt="Add attachment panel" src="screenshots/attachment-add-panel.png" />
  <br>
  <sub><em>The Add attachment panel with its scene thumbnail preview.</em></sub>
</p>

| | Copy (default) | Link |
|---|---|---|
| Where the `.duf` lives | duplicated into the project's `.assets/` | stays where it is |
| Portable with the project | ✅ yes | ❌ points at an external file |
| Removing the attachment | deletes the copied `.duf` (optionally kept) | never touches your original |

Each card shows its thumbnail (from the scene's `.tip.png`/`.png` sidecar, or the
name's initials), its name and description, a storage badge, and two actions:
**Open scene in Daz** and **Remove attachment**.

**Open scene in Daz** is the only in-app action (Daz must be the registered
handler). From there you work in Daz as usual: dial your character on top of the
base, save a new `.duf`, and back in the studio **Add character** pointing at it.

## Shapes (the Assets tab)

Every project also has an **Assets** tab, right after Characters. It is always there,
whether attachments are enabled or not, and holds **shapes**: Genesis 8 or 8.1 Daz scenes
whose body you want to bring to a Genesis 9 character. Press **Add shape** and choose the
`.duf`, or drop it on the page while the tab is open. The studio reads the generation and
the gender from the scene, and refuses one that isn't exactly one Genesis 8 or 8.1
character. Copying and linking work as above; copies go to `.assets/shapes/`.

### Transferring a shape to Genesis 9

This uses Daz's own **Shape Transfer** utility. It comes with Daz Premier and needs
Daz Studio 6 as the active installation (**Settings › General**).

1. Open a Genesis 9 character of the same gender and press **Shape Transfer**, next to
   **Add scene**. The button appears once the project has a matching shape. To make a
   **new** Genesis 9 character from a shape instead, press **Transfer to G9** on the shape's
   card in the Assets tab.
2. Choose the shape and name the morph. **Create a head morph too** is off, so you get the
   body alone.
3. Check the shape's dials (**Show dials**). The studio reads them from the shape scene.
   A dial ticked **As Genesis 9 dial** is set to 0 for the transfer and set on Genesis 9
   afterwards, so it stays a dial there. Measured counterparts (also under another name)
   are ticked for you. A Genesis 9 dial of the same name, marked **same name, not
   measured**, is only suggested: tick it if it looks the same on Genesis 9. Everything
   not ticked becomes part of the morph, exactly as it looks. A tick or untick counts for
   this shape; **Always dial** or **Always morph** makes it a rule for every shape. The rules are listed under
   **Settings › Daz scripts**.
4. Close Daz Studio 6 if it is open, then press **Start Daz Studio**.
5. When Daz shows its dialog, press **Convert** and change nothing else there.

The studio removes clothing, hair and geografts and sets the pose to zero before the
transfer, all in memory: your shape scene is never saved. The new morph is on Genesis 9
under **Actor › Shape Transfer** in the Shaping pane (a head morph under **Head › Shape
Transfer**), and the shape's card names it. The morph moves the joints with it, as Daz's
own shapes do, so a figure bends at its own elbows and knees at any dial value. Transferring
again under the same name replaces the morph; if you cancel, the earlier one stays.

### Applying the shape to a scene

After a transfer the dialog goes straight on to **Apply to scene**. You can also come back
at any time: **Shape Transfer** lists what this shape was **Already transferred** to, one
entry per morph name.

1. Pick one of the character's scenes. The table shows what Genesis 9 gets: the morph at
   100 %, the **Proportion Height** Daz worked out, and the dials that were reset.
2. Close Daz Studio 6 if it is open, then press **Apply shape**.
3. Daz opens the scene with the shape on it and the rigging adjusted. **The scene is not
   saved**: check the figure, then save it yourself. Do this for each outfit scene.

From **Transfer to G9** on a shape card there is no scene to pick: Daz opens a new scene
with a fresh Genesis 9 and puts the shape on it. Tick **Add Golden Palace** (a female
shape) or **Add Dicktator** (a male one) to have the geograft fitted as well; it needs the
Genesis 9 version of that product in your library. Save the scene where the new character
should live, then create the character from it.

- The same dial moves Genesis 9 by another amount than Genesis 8, so the values are scaled:
  **Legs Length** × 0.83, **Breasts Up-Down** × 2, and so on. The table names each factor,
  and the Genesis 9 dial where it is called something else.
- **Thigh, Shin** and **Pelvic Length** need the product Shape Shift for Genesis 9.
- A dial taken 1:1 because of its name was never measured. If the figure looks off there,
  keep that dial in the morph and transfer again.
- Where areola and navel dials are scaled, the match is a rough one. A shape transferred
  before the dials were matched may still list a dial as **not transferred**.
- Shapes the figure already had stay on and add up with the new one. The dialog names them.

## On disk

Everything lives in a hidden **`.assets/`** folder inside the project —
`assets.json` is the registry, and copied scenes and their thumbnails sit beside
it. There is **no global/shared attachment library**: attachments belong to one
project only, and changing the project's characters subfolder never touches
`.assets`.

The adjacent **Show the Daz Products tab** switch is a separate
feature — see [Daz product scanning](./product-scanning.md).

[← Guide overview](./README.md)
