#include "DTHInteract.h"
#include "DTHInteractGuides.h"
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

#endif
