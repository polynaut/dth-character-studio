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

A Genesis 9 woman with Golden Palace and a Genesis 9 man with Dicktator can
share a level and play a paired animation. The body motion comes from that
animation. The opening of the Golden Palace morphs is a separate step.

Daz couple animations keep the body preset and the genital preset apart. A
DazToHue retarget brings the body animation onto the Unreal skeleton. The
studio does not retarget those files, and it does not ship them.

**DTH Character Studio Interact** is the studio's contact plugin. It is
written in C++ so that it can also run in a packaged game. So far it has only
been tested in the editor (Simulate, Unreal Engine 5.8), not in a packaged
game. Close Unreal and tick the plugin in the project's
[Utils drawer](./03-first-project.md#linking-unreal-projects). The studio
compiles it for the project's engine, which takes a minute or more. **Stop
compiling** in the drawer ends it; the project is then left as it was. This
needs Windows, an engine from the Epic launcher and the Visual Studio C++ build
tools.
After the project moves to another engine version, the drawer offers the plugin
again, because it has to be compiled for that engine.

In play, the plugin pairs a mesh that has `gp9_vagina` and `genVaginaOpen` with
the nearest mesh that has `dk9_glans_tip`. It sets `genVaginaOpen` as the tip
approaches the opening. A thinner shaft opens it less: the value reaches 1 at
the **Full Open Circumference** in the project settings. `genVaginaStretch` stays
as the figure already has it.

The plugin also bends the Dicktator shaft in a smooth curve into the opening
and along the vaginal path. The base of the shaft stays with the body, so the
hips no longer need a perfect match. This was tested with the male figure on
**Use Animation Asset**. A figure that runs an anim blueprint of its own is
meant to work the same way and has not been tested.

When both kinds of figure are in the open level, the editor creates one anim
blueprint per male mesh in `/Game/DTHCharacterStudioInteract` and shows a
notice. It runs the figure's own DazToHue post-process first and the **DTH
Shaft Guide** node after it, and it stores the shaft circumference measured on that
mesh. The DazToHue assets and the `DG_DTH_DQS` deformer stay as they are. If a
figure is only spawned in play, place it in a level once so this asset exists
before you package.

The circumference is measured once. After you reimport a changed mesh, open
its guide asset, select the **DTH Shaft Guide** node and click **Recalibrate**
in the Details panel. The same **Shaft Calibration** section is under **Class
Defaults**. Tick **Override Circumference** there to enter your own value.
Recalibrating keeps that override, and unticking it returns to the measured
value. **Resulting Opening** shows how far the value opens `genVaginaOpen`.
Save the asset afterwards.

The editor saves these assets without asking and does not add them to source
control. Add them yourself: on a machine without them the game runs with
guidance off. When a mesh is renamed, moved or deleted, its old asset stays
behind. The plugin leaves it out of cooks, names it in the Output Log and
shows a notice when the editor starts. **Tools → Clean Up Shaft Guides…** in
Unreal lists these assets in Unreal's own delete dialog. Nothing is deleted
until you confirm there.

<details>
<summary><strong>Settings and manual setup</strong></summary>

Distances, speeds and the automatic setup are under **Project Settings →
Plugins → DTH Character Studio Interact**.

Each figure gets a **DTH Interact** component when play starts. Add one
yourself to fix a partner, switch guidance off or override the circumference for that
one figure. In
play it shows depth, offset and weights.

To use your own graph, put the **DTH Shaft Guide** node last in that graph and
click **Recalibrate** on it. It measures the preview mesh of that anim
blueprint. The plugin then keeps the
generated blueprint off for that figure. Turn off **Auto Prepare** if you do
not want it created at all. This setup has not been tested yet.

</details>

[← The docs index](./README.md)
