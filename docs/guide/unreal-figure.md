# The figure in Unreal

The studio's part ends when the export reaches your Unreal project. Setting the
character up there is DazToHue's part, and its
[Quick Start](https://docs.google.com/document/d/1LYXl90FCXPX5KVpru4_T_hCY_XLr9vinR_9zYENPHUw/edit?tab=t.0)
walks through it step by step. This page is the short version: who does what,
and the few settings that decide whether the figure bends correctly.

## Who does what

| Step | Done by |
| --- | --- |
| The **first import** of a character into a project | You, in Unreal: import the `.dth` file of the Houdini export (in the character's `export/<set>/` folder) once, into the folder where the character should live. That import sets up the materials, the curves and the animation blueprint. |
| Every later update | The studio's [Send to Unreal](./06-into-houdini.md#send-to-unreal). It re-imports the meshes, their morph targets, the pose assets and the textures on top of what is there, wherever you moved the assets. |
| Posing and animating | Unreal. The studio exports **no body poses**. The ROM is an animation only in name: it exists so Houdini can build the morphs and joint correctives from it. |

**The `.dth` import needs one project setting.** Unreal has to be told what to do
with a `.dth`. The studio sets it for you: press **Install DTH importer
pipeline** in the [Utils drawer](./03-first-project.md#linking-unreal-projects) of the Unreal
project. By hand it is under **Project Settings → Interchange**, where the
DazToHue translator is mapped to the two DazToHue pipelines
(`DazToHueObjectPipeline` and `DazToHueImporterPipeline`). It is set once per
project. Without it the import runs and creates nothing. A mapping that is
stored only under the project's `Saved/Config` folder is not part of a
versioned project, so a fresh checkout or a copied project does not have it;
in `Config/DefaultEngine.ini` it travels with the project.

A re-import does not run the first import's setup again. Blueprint, deformer,
materials and curves stay as they are on the character.

## What makes the figure bend correctly

Two settings on the character's **Skeletal Mesh** asset carry the result of the
whole pipeline. Both follow from the **skinning** the character was built with
(DQS or Linear, shown in the
[character's subtitle](./04-first-character.md)): it is one decision from the
ROM through Houdini to here, and the two ends have to agree.

- **Post Process Anim Blueprint.** The joint correctives (JCMs) are not baked
  into the mesh. An animation blueprint applies them while the character moves,
  from the real joint angles, and it drives the face as well. DazToHue ships
  one per base figure, per skeleton (its own or the UE5 Mannequin) and per
  skinning method. For a Genesis 9 on the Mannequin skeleton that is
  `ABP_DTH_DQS_Genesis9_UE` for DQS and `ABP_DTH_Genesis9_UE5` for Linear.
- **Default Mesh Deformer** (DQS only): `DG_DTH_DQS`. Without it Unreal skins
  the character linearly, and the DQS correctives are then the wrong ones for
  it. Use it only on a character that was DQS from the start. A Linear
  character gets no deformer; DazToHue recommends recomputing tangents on its
  strongly morphed material sections instead.

Both live on the **skeletal mesh**. A static mesh made from the character, or
any baked copy of it, has neither: it keeps the pose and loses the correctives
and the skinning. Keep the character a skeletal mesh wherever it has to look
right.

## When a joint looks wrong

Check these before changing a pose, a weight or a morph:

| What you see | First check |
| --- | --- |
| Importing a `.dth` creates nothing | Is the **DTH importer pipeline** installed in this project (see above)? |
| An elbow, knee or shoulder that pinches or collapses | Is the Post Process Anim Blueprint set, and is it the one for this figure and skinning? On a DQS character, is `DG_DTH_DQS` set? |
| It looks right in the level but wrong in an editor preview | Is the post-process blueprint running there? The Control Rig editor has its own **Enable** button for it. |
| Face controls do nothing | The post-process blueprint is not running, or the character's animation curves are missing (Quick Start: *Adding the missing facial animation curves*). |
| Shading breaks where a morph deforms strongly (Linear) | *Recompute Tangents* on that material section, with *Support Compute Skin Cache* on in the project settings. |
| Limbs stretch or shrink under an animation made for the Mannequin | The skeleton's translation retargeting options (Quick Start: *Setting retargeting options*). |

## Animations and rigs

A character exported for the **UE5 Mannequin** skeleton shares that skeleton
(`SK_Mannequin`, not the UE4 `SK_Mannequin_Skeleton`), so animations made for
the Mannequin play on it, and the post-process blueprint adds the correctives
on top of whatever plays.

For your own poses and animations DazToHue ships **modular Control Rig**
modules, body and face among them. The Quick Start's *Adding a
control rig* section sets one up.

## Contact between two figures

The optional **DTH Character Studio Interact** plugin handles the contact
between a Genesis 9 woman with Golden Palace and a Genesis 9 man with
Dicktator, vaginal or anal. You bring the paired body animation, and the
plugin takes care of two things while it plays:

- **Opening.** It opens `genVaginaOpen` or `genAnusOpen` as the tip of the
  shaft approaches. A thinner shaft opens it less.
- **Guidance.** It bends the shaft in a smooth curve into the opening and
  along the path behind it. The base stays with the body, so the hips don't have
  to line up perfectly.

> [!NOTE]
> So far the plugin has only been tested in the editor (Simulate, Unreal
> Engine 5.8) with the male figure set to **Use Animation Asset**. It is
> written in C++ to also run in a packaged game, but neither that nor a figure
> driven by its own anim blueprint has been tested. On the doggystyle clip
> of playground animation 06, Play in Unreal Engine 5.8, **Anal** guided the
> tip onto the anal axis.

### Install the plugin

You need Windows, an Unreal Engine from the Epic launcher and the Visual
Studio C++ build tools.

1. Close Unreal.
2. Open the [Utils drawer](./03-first-project.md#linking-unreal-projects) of
   your Unreal project.
3. Tick **DTH Character Studio Interact** and press **Install**.

<p align="center">
  <img width="900" alt="The Utils drawer of an Unreal project with DTH Character Studio Interact ticked" src="screenshots/unreal-utils-interact.png" />
  <br>
  <sub><em>The plugin is opt-in, so you tick it yourself.</em></sub>
</p>

The studio compiles the plugin for the project's engine, which takes a minute
or more. **Stop compiling** cancels this and leaves the plugin uninstalled.
If you later move the project to another engine version, the drawer offers to
compile it again.

### Set up the figures

The plugin sets itself up. It is active the next time you start Unreal, and
you can check that under **Edit → Plugins**, where it is listed as **DTH
Character Studio Interact**. It creates its own guide asset and adds a **DTH
Interact** component to each figure when play starts, so you don't have to
add a node or change a mesh.

1. Drag both skeletal meshes into the same level.
2. Wait a moment. The editor creates a guide asset for the male mesh in
   `/Game/DTHCharacterStudioInteract` and shows a notice.
3. Select each figure and assign its half of the paired animation in the
   **Details** panel:
   - **Animation Mode**: **Use Animation Asset**
   - **Anim to Play**: the figure's clip
   - **Looping** and **Playing**: both on (the default)
4. Line the figures up. Both clips have to run in sync, so give them the same
   **Initial Position**. If your figures have other proportions
   than the ones the clips were made for, move one figure until the shaft
   roughly hits the opening. By default the plugin fully makes up for a
   sideways offset of up to 10 cm.
5. Start **Play** or **Simulate** (**Alt+S**). The plugin pairs each Golden
   Palace figure with the nearest Dicktator figure. It uses the vaginal
   opening unless you [choose anal](#choose-vaginal-or-anal) for that
   animation. To see what it is doing,
   [check the live values](#check-the-live-values).

The studio neither ships nor retargets paired animations. Daz couple
animations keep the body and genital presets apart, and a DazToHue retarget
only brings the body motion over.

The guide asset is an anim blueprint. It runs the figure's own DazToHue
post-process first and the **DTH Shaft Guide** node after it. Your DazToHue
assets and the `DG_DTH_DQS` deformer stay untouched.

<p align="center">
  <img width="860" alt="Anim graph of a guide asset: Input Pose, the DazToHue post-process, DTH Shaft Guide and Output Pose" src="screenshots/capture-shaft-guide-graph.png" />
  <br>
  <sub><em>The generated guide: the DazToHue post-process runs first, then the shaft guide.</em></sub>
</p>

> [!IMPORTANT]
> The editor saves guide assets on its own but does not add them to source
> control. Add them yourself, because without them guidance is off on other
> machines. If your figures only spawn during play, place both in a level once
> so the asset exists before you package.

<details>
<summary><strong>Choose vaginal or anal</strong></summary>
<table><tr><td>

The plugin never reads the clip for this. The two openings lie only about
5 cm apart, so the animation cannot say which one is meant. The default is
vaginal. For an anal animation you set **Anal** yourself on one of the two
figures:

1. Select one of the two figures, click **+ Add** in the **Details** panel and
   choose **DTH Interact**.
2. Set **Target Opening** to **Anal**. If both figures name one, the
   receiving figure wins. Leave it on **Project Default** for a vaginal
   animation.

**Default Target Opening** in the [project settings](#settings-and-manual-setup)
is **Vaginal**. Change it only if every figure left on **Project Default**
should use the anal opening.

**Two Dicktator figures.** Add the component to the receiving figure, tick
**Dicktator Receives** and set **Target Opening** to **Anal**. It then offers
its anal opening and drives `dk9AnusOpen`. Without the receive tick,
Dicktator figures never pair with each other. The default opening is
vaginal, which that figure does not have, so without **Anal** they do not
pair either. How far it opens depends on that figure's `AnusOpen` art
direction frame.

</td></tr></table>
</details>

<details>
<summary><strong>Check the live values</strong></summary>
<table><tr><td>

Unreal hides the component the plugin adds on its own. To watch the values
or to set **Target Opening**, add the component yourself. The plugin then
uses yours, also when you add it while play is already running. A second
figure on the same actor keeps its own component.

1. Select one of the two figures, click **+ Add** in the **Details** panel
   and choose **DTH Interact**.
2. Start **Simulate**, select that figure and then its **DTHInteract**
   component.
3. Expand **State** under **DTH Interact**.

- **Partner** stays `None` until the figures are paired. After that it shows
  the path of the other figure's component.
- **Active Opening** names the opening the pair uses.
- **Guide Weight** rises toward 1 while the shaft is guided.
- **Open Weight** rises as the opening reacts. **Depth** and **Lateral
  Offset** give the tip's position in cm.

Once paired, Unreal lists these values twice: first the partner's, then those
of the selected figure. **Guide Weight** only moves on the side with the
shaft, the opening values only on the receiving side, so one component is
enough to watch both.

</td></tr></table>
</details>

### Adjust the opening

The guide asset stores the shaft circumference measured on the mesh. To change
it, open the asset, select the **DTH Shaft Guide** node and look under
**Shaft Calibration** in the Details panel. **Class Defaults** shows the same
section.

<p align="center">
  <img width="547" alt="Shaft Calibration in the Details panel with Recalibrate, Override Circumference and Resulting Opening" src="screenshots/capture-shaft-calibration.png" />
  <br>
  <sub><em>An override of 15 cm opens <code>genVaginaOpen</code> to 0.78 with the default settings.</em></sub>
</p>

| Control | What it does |
| --- | --- |
| **Recalibrate** | Measures the shaft again. Use it after you reimport a changed mesh. |
| **Override Circumference** | Uses your own value. Recalibrating keeps it, and unticking returns to the measured one. |
| **Resulting Opening** | Shows how far this value opens `genVaginaOpen` at full contact. |
| **Resulting Anal Opening** | The same for the anal opening. |

Save the asset afterwards. You don't need to compile it.

By default the opening reaches 1 at a circumference of 19.24 cm. That number
comes from one test figure. If the opening looks too wide or too tight for
your characters, change **Full Open Circumference** or **Anal Full Open
Circumference** in the [project settings](#settings-and-manual-setup): a
higher value opens less. The shape of the opening itself comes from the
`VaginaOpen` or `AnusOpen` art direction frame in
[the ROM definition](./04-first-character.md#the-rom-definition).

<details>
<summary><strong>Settings and manual setup</strong></summary>
<table><tr><td>

The project-wide settings are under **Project Settings → Plugins → DTH
Character Studio Interact**:

- **Auto Attach** gives every matching figure a **DTH Interact** component
  when play starts. Turn it off to include only figures you added the
  component to.
- **Auto Prepare** creates the guide assets automatically.
- **Default Target Opening** (**Vaginal**) decides [which opening](#choose-vaginal-or-anal)
  a pair uses until a figure says otherwise.
- **Pair Distance** (40 cm) is how close the tip and the opening must be to
  form a pair.
- **Approach Distance** (8 cm) is where the opening starts to react.
- **Full Open Circumference** and **Anal Full Open Circumference** (both
  19.24 cm) are the circumferences at which each opening reaches 1.
- **Guide Tolerance** (10 cm) is how far the animated shaft may miss the
  opening and still be fully guided.
- **Open Speed** and **Guide Speed** set how quickly both effects fade in and
  out.

Add a **DTH Interact** component to a figure yourself to control just that
one. **Fixed Partner** picks its partner, unticking **Guide Shaft** turns
guidance off, and **Shaft Circumference Override** wins over the guide asset.
The same component shows the [live values](#check-the-live-values).

**Your own graph (untested).** Put the **DTH Shaft Guide** node last in your
anim blueprint and click **Recalibrate** on it. It measures that blueprint's
preview mesh. The plugin then leaves the generated guide off for that figure.

</td></tr></table>
</details>

<details>
<summary><strong>Remove old guide assets</strong></summary>
<table><tr><td>

When you rename, move or delete a male mesh, its old guide asset stays behind.
The plugin leaves such assets out of cooks, lists them in the Output Log and
shows a notice when the editor starts.

To remove them, choose **Tools → Clean Up Shaft Guides…** in Unreal. It opens
Unreal's delete dialog, and nothing is deleted until you confirm there.

</td></tr></table>
</details>

<details>
<summary><strong>When nothing happens</strong></summary>
<table><tr><td>

- **No guide asset appears.** Both figures must be in the open level. The
  female mesh needs the bone `gp9_vagina` and the morph `genVaginaOpen`, or
  `gp9_rectum_01`, `gp9_rectum_07` and `genAnusOpen`. The male mesh needs the
  bone `dk9_glans_tip`. With two Dicktator figures, one needs **Dicktator
  Receives**. Also check that **Auto Prepare** is on.
- **The figures don't pair.** Move them closer or raise **Pair Distance**.
  A **Target Opening** the receiving mesh lacks also prevents a pair, and
  the default **Vaginal** is such a choice for a receiving Dicktator
  figure. A receiving Dicktator figure needs `dk9_rectum_01`,
  `dk9_rectum_07` and `dk9AnusOpen`, plus **Target Opening** set to
  **Anal**.
- **The wrong opening reacts.** Set **Target Opening** to **Anal** on one of
  the two figures of that animation.
- **The shaft isn't guided.** The shaft has to point roughly at the opening
  and pass within **Guide Tolerance**. For a vaginal opening it also has to
  face the shaft, with the shaft base outside the opening. An anal opening
  may cross that approach, but guidance stays off when the canal points back
  at the shaft. Move the figures closer or raise that tolerance. Guidance
  also stays off when the post-process is disabled or replaced on that
  figure. The Output Log names a missing or mismatched guide, and a
  **Target Opening** or **Dicktator Receives** that the mesh cannot use.
- **The opening doesn't react.** The tip has to be within 10 cm of the
  opening's axis. The plugin only drives the opening morphs and leaves
  others, such as `genVaginaStretch`, alone.

</td></tr></table>
</details>

[← The docs index](./README.md)
