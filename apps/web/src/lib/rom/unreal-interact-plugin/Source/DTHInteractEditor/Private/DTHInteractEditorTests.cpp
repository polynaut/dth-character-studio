#include "AnimGraphNode_DTHShaftGuide.h"
#include "AnimGraphNode_Root.h"
#include "Animation/AnimBlueprint.h"
#include "Animation/AnimBlueprintGeneratedClass.h"
#include "DTHInteract.h"
#include "DTHInteractEditorLibrary.h"
#include "DTHInteractGuides.h"
#include "EdGraphSchema_K2.h"
#include "IDetailsView.h"
#include "IDetailTreeNode.h"
#include "IPropertyRowGenerator.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Modules/ModuleManager.h"
#include "PropertyEditorModule.h"
#include "UObject/Package.h"
#include "Misc/AutomationTest.h"
#include "Misc/PackageName.h"
#include "ToolMenus.h"

#if WITH_DEV_AUTOMATION_TESTS

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractOrphanedGuidesTest, "DTHInteract.OrphanedGuides", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractOrphanedGuidesTest::RunTest(const FString&)
{
	// What the cook leaves out and the clean-up offers for deletion. A guide
	// that is wrongly called orphaned would be both, so this is the list that
	// must not be wrong.
	const auto Asset = [](const FString& Folder, const FString& Name, const TCHAR* Class)
	{
		return FAssetData(FName(*(Folder / Name)), FName(*Folder), FName(*Name), FTopLevelAssetPath(TEXT("/Script/Engine"), Class));
	};
	const auto GuideOf = [&Asset](const FAssetData& Mesh)
	{
		const FString Package = DTHInteract::GuidePackageName(Mesh.AssetName.ToString(), Mesh.GetObjectPathString());
		return Asset(FPackageName::GetLongPackagePath(Package), FPackageName::GetShortName(Package), TEXT("AnimBlueprint"));
	};
	const FAssetData Matt = Asset(TEXT("/Game/Characters/Matt"), TEXT("Matt_G9"), TEXT("SkeletalMesh"));
	const FAssetData Moved = Asset(TEXT("/Game/Characters/Old"), TEXT("Matt_G9"), TEXT("SkeletalMesh"));
	const FAssetData Other = Asset(TEXT("/Game/Characters/Lara"), TEXT("Lara_G81"), TEXT("SkeletalMesh"));
	const FAssetData Stray = Asset(FString(DTHInteract::GuideFolder), TEXT("M_Notes"), TEXT("Material"));
	const TArray<FAssetData> Guides = {GuideOf(Matt), GuideOf(Moved), GuideOf(Matt), Stray};

	TArray<FAssetData> Live, Orphaned;
	DTHInteractEditor::SplitGuides(Guides, {Matt, Other}, Live, Orphaned);
	TestEqual(TEXT("one live guide, listed once"), Live.Num(), 1);
	TestEqual(TEXT("one orphaned guide"), Orphaned.Num(), 1);
	if (Live.Num() == 1) TestEqual(TEXT("the guide of the mesh that is there"), Live[0].PackageName, GuideOf(Matt).PackageName);
	if (Orphaned.Num() == 1) TestEqual(TEXT("the guide of the mesh that moved"), Orphaned[0].PackageName, GuideOf(Moved).PackageName);

	// A registry without a single mesh was not read. Nothing is orphaned then.
	Live.Reset();
	Orphaned.Reset();
	DTHInteractEditor::SplitGuides(Guides, {}, Live, Orphaned);
	TestEqual(TEXT("no mesh keeps every guide"), Live.Num(), 2);
	TestEqual(TEXT("no mesh orphans none"), Orphaned.Num(), 0);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractCleanUpMenuTest, "DTHInteract.CleanUpMenu", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractCleanUpMenuTest::RunTest(const FString&)
{
	// The clean-up is only as explicit as it is findable: the entry has to
	// be in the level editor's Tools menu.
	UToolMenu* Menu = UToolMenus::Get()->FindMenu("LevelEditor.MainMenu.Tools");
	FToolMenuSection* Section = Menu ? Menu->FindSection("DTHCharacterStudio") : nullptr;
	TestNotNull(TEXT("the Tools menu"), Menu);
	TestNotNull(TEXT("the DTH Character Studio section"), Section);
	TestNotNull(TEXT("the Clean Up Shaft Guides entry"), Section ? Section->FindEntry("DTHCleanUpShaftGuides") : nullptr);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractCalibrationTest, "DTHInteract.Calibration", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractCalibrationTest::RunTest(const FString&)
{
	// A guide without a mesh: the override has to reach the compiled class
	// without a compile, survive a compile, and show in Class Defaults.
	UPackage* Package = CreatePackage(TEXT("/Temp/DTHInteractTest/ABP_Test"));
	UAnimBlueprint* Blueprint = Cast<UAnimBlueprint>(FKismetEditorUtilities::CreateBlueprint(UDTHShaftGuideAnimInstance::StaticClass(), Package, TEXT("ABP_Test"), BPTYPE_Normal, UAnimBlueprint::StaticClass(), UBlueprintGeneratedClass::StaticClass()));
	if (!TestNotNull(TEXT("blueprint"), Blueprint)) return false;
	UEdGraph* Graph = nullptr;
	for (UEdGraph* G : Blueprint->FunctionGraphs)
	{
		if (G && G->GetFName() == UEdGraphSchema_K2::GN_AnimGraph) Graph = G;
	}
	TArray<UAnimGraphNode_Root*> Roots;
	if (Graph) Graph->GetNodesOfClass(Roots);
	if (!TestEqual(TEXT("anim graph root"), Roots.Num(), 1)) return false;
	FGraphNodeCreator<UAnimGraphNode_DTHShaftGuide> Creator(*Graph);
	UAnimGraphNode_DTHShaftGuide* Node = Creator.CreateNode(false);
	Node->Node.Calibration.MeasuredCircumference = 18.f;
	Creator.Finalize();
	for (UEdGraphPin* Out : Node->Pins)
	{
		for (UEdGraphPin* In : Roots[0]->Pins)
		{
			if (Out->Direction == EGPD_Output && In->Direction == EGPD_Input) Graph->GetSchema()->TryCreateConnection(Out, In);
		}
	}
	FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::SkipGarbageCollection);
	const auto Compiled = [Blueprint]() { return DTHInteract::FindCalibration(Blueprint->GeneratedClass->GetDefaultObject<UAnimInstance>()).Effective(); };
	TestEqual(TEXT("measured value compiled"), Compiled(), 18.f);

	TestTrue(TEXT("override set"), UDTHInteractEditorLibrary::SetShaftCircumferenceOverride(Blueprint, 15.f));
	TestEqual(TEXT("override without a compile"), Compiled(), 15.f);
	FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::SkipGarbageCollection);
	TestEqual(TEXT("override after a compile"), Compiled(), 15.f);

	TestEqual(TEXT("nothing to measure"), UDTHInteractEditorLibrary::RecalibrateShaftGuide(Blueprint), 0.f);
	TestEqual(TEXT("a failed measurement keeps the value"), UDTHInteractEditorLibrary::GetShaftCalibration(Blueprint).MeasuredCircumference, 18.f);

	TestTrue(TEXT("override off"), UDTHInteractEditorLibrary::SetShaftCircumferenceOverride(Blueprint, 0.f));
	TestEqual(TEXT("back to the measured value"), Compiled(), 18.f);

	if (GIsEditor && !IsRunningCommandlet())
	{
		// Persona holds the engine's own layouts for anim instances and graph
		// nodes, and only asks a graph node for its rows in a real Details view.
		FModuleManager::Get().LoadModule("Persona");
		FPropertyEditorModule& Module = FModuleManager::LoadModuleChecked<FPropertyEditorModule>("PropertyEditor");
		const TSharedRef<IPropertyRowGenerator> Rows = Module.CreatePropertyRowGenerator(FPropertyRowGeneratorArgs());
		Rows->SetObjects({Blueprint->GeneratedClass->GetDefaultObject()});
		TestTrue(TEXT("calibration in Class Defaults"), Rows->GetRootTreeNodes().ContainsByPredicate([](const TSharedRef<IDetailTreeNode>& Row) { return Row->GetNodeName() == TEXT("DTHShaftCalibration"); }));

		const TSharedRef<IDetailsView> View = Module.CreateDetailView(FDetailsViewArgs());
		bool bSeen = false;
		View->SetIsCustomRowVisibleDelegate(FIsCustomRowVisible::CreateLambda([&bSeen](FName, FName Category) { bSeen |= Category == TEXT("DTHShaftCalibration"); return true; }));
		View->SetObject(Node);
		TestTrue(TEXT("calibration on the node"), bSeen);
		View->SetIsCustomRowVisibleDelegate(FIsCustomRowVisible());
		View->SetObject(nullptr);
	}
	Blueprint->ClearFlags(RF_Standalone | RF_Public);
	Package->SetDirtyFlag(false);
	return true;
}

#endif
