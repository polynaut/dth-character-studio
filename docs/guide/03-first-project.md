# 3 · Your first project

A project groups the characters of one production. On disk it is a **folder you
choose**, marked by a single **`.dcsp`** file — keep it wherever you keep that
production's files and back it up with them.

## Create it

<p align="center">
  <img width="900" alt="home screen, new project panel" src="screenshots/home-new-project.png" />
  <br>
  <sub><em>The New project panel on the Home screen.</em></sub>
</p>

1. On the **Home** screen press **New project**.
2. **Choose folder…** — pick the folder the project should live in (or drop a
   folder anywhere onto the Home screen).
3. Give it a **Project name** and press **Create**.

The project opens **in its own window**. From now on you can also open it by
double-clicking the `.dcsp` in Explorer, or from the Home screen's recent list.

<p align="center">
  <img width="900" alt="Home screen with the project in the recent list" src="screenshots/home.png" />
  <br>
  <sub><em>The Home screen — recently opened projects reopen with one click.</em></sub>
</p>

<p align="center">
  <img width="900" alt="Project open in its own window" src="screenshots/project-open-window.png" />
  <br>
  <sub><em>The project opens in its own window.</em></sub>
</p>

## Good to know

- Every character becomes a **subfolder of the project** — definition, scenes and
  generated files live together, so the project folder is self-contained.
- Beside **Characters** the project page has **Assets**
  ([shapes](./attachments.md#shapes-the-assets-tab)), **Notes** (freeform markdown) and
  **Operations** (the project-level danger zone). Enabling
  [attachments](./attachments.md) adds an **Attachments** tab.
- Per-project options live in **Settings → Project**; the defaults are fine for a
  first run. One is destructive: changing **Characters subfolder** later *moves*
  the existing character folders.
- **Path chips** — the monospace path badges all over the app — **copy the full
  path on click**, and **Alt+click opens the location in Explorer**. A chip with a
  pencil edits the value in place. The same Alt+click works on every linked card.

  <p align="center">
    <img width="372" alt="Clicking a path chip copies the full path" src="clips/path-chip-copy.webp" />
    <br>
    <sub><em>Hover shows the copy badge; a click copies the full path.</em></sub>
  </p>

  <p align="center">
    <img width="160" alt="A path chip with Alt held — click opens the location in Explorer" src="screenshots/detail-path-chip-alt.png" />
    <br>
    <sub><em>Holding <strong>Alt</strong> flips the badge to a folder — Alt+click opens the path's location in Explorer.</em></sub>
  </p>

## Linking Unreal projects

The bar docked to the bottom of the project window holds the **Unreal projects**
this studio project feeds. Link `.uproject` files with the button or by dropping
them onto the bar — links only: the files stay where they are, and unlinking
never deletes anything.

- **The open button** launches the project in Unreal Engine; **Alt+click** shows
  it in Explorer. The rest of the card is inert — no accidental launches.
- **The Utils button** (🔧, the same one the Daz-scene and Houdini cards carry)
  opens the project's **Utils** drawer. Its **Install** tab lists what can go into
  the project, with **whatever the project doesn't have yet already ticked** — so
  the usual move on a freshly linked project is to press **Install**.
  - the linked DTH release's *Unreal Engine Content* (into `Content/DazToHue`);
  - the **DTH Character Studio Runner**, marked **built in** because it ships
    inside the app — the small Python plugin that makes
    [Send to Unreal](./06-into-houdini.md#send-to-unreal) work. Restart the editor
    once after installing it;
  - the optional **DTH Character Studio Interact** plugin, also **built in**.
    It opens the Golden Palace morph when a Dicktator figure meets a Golden
    Palace figure, and keeps the Dicktator shaft on that opening. The studio
    compiles it for your engine, so the row only shows once the studio has
    found that engine. It starts unticked, unless the project already holds
    an older copy of it. See
    [The figure in Unreal](./unreal-figure.md#contact-between-two-figures);
  - every plugin build from your
    [Unreal Engine Plugins folders](./02-setup.md#unreal-engine-plugins) matching
    this project's engine version.

  Anything already installed and current starts **unticked** — tick it to install
  it again, which overwrites it with the offered build (project-local additions
  inside the folders survive). Two things are never ticked for you even when
  missing: a build compiled against another engine build, and — on a project whose
  engine association is a source-build GUID — every plugin build, since only you
  know which one fits.
  Above that list, **Project settings** checks whether Unreal knows how to import a
  `.dth` file. If not, press **Install DTH importer pipeline**. It adds the setting to
  the project's `Config/DefaultEngine.ini` and keeps your other import settings.
  Restart Unreal afterwards if the project is open.
- **An amber ⚠ on a card** means that project still needs something: no DTH
  content in it yet, or a **DTH Character Studio Runner** older than the one this
  app ships (a [send](./06-into-houdini.md#send-to-unreal) is then refused rather
  than attempted). Click the ⚠ — it opens the same Utils drawer, with the fix
  ticked.
- **Creating the Unreal project itself is Unreal's job** — its New Project screen
  is where the templates live. Make it in Unreal, then link it here.

<p align="center">
  <img width="900" alt="Unreal projects footer bar with a linked project card" src="screenshots/project-unreal-footer.png" />
  <br>
  <sub><em>A linked Unreal project card in the footer bar.</em></sub>
</p>

[← One-time setup](./02-setup.md) · [Next: Your first character →](./04-first-character.md)
