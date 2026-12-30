#include "AnimGraphNode_DTHShaftGuide.h"
#include "DTHInteractEditorLibrary.h"
#include "DTHInteractGuides.h"

#include "AnimGraphNode_LinkedAnimGraph.h"
#include "AnimGraphNode_LinkedInputPose.h"
#include "AnimGraphNode_Root.h"
#include "Animation/AnimBlueprint.h"
#include "Animation/AnimBlueprintGeneratedClass.h"
#include "Animation/AnimClassInterface.h"
#include "AnimationGraphSchema.h"
#include "AnimationRuntime.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "Components/SkeletalMeshComponent.h"
#include "Containers/Ticker.h"
#include "DTHInteractCore.h"
#include "EdGraphSchema_K2.h"
#include "Editor.h"
#include "Engine/MemberReference.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/Actor.h"
#include "Framework/Notifications/NotificationManager.h"
#include "GameDelegates.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Misc/PackageName.h"
#include "Modules/ModuleManager.h"
#include "ObjectTools.h"
#include "Rendering/SkeletalMeshLODModel.h"
#include "Rendering/SkeletalMeshModel.h"
#include "ToolMenus.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"
#include "UObject/UObjectIterator.h"
#include "Widgets/Notifications/SNotificationList.h"

#define LOCTEXT_NAMESPACE "DTHInteractEditor"

DEFINE_LOG_CATEGORY_STATIC(LogDTHInteractEditor, Log, All);

FText UAnimGraphNode_DTHShaftGuide::GetNodeTitle(ENodeTitleType::Type) const
{
	return LOCTEXT("Title", "DTH Shaft Guide");
}

FText UAnimGraphNode_DTHShaftGuide::GetTooltipText() const
{
	return LOCTEXT("Tooltip", "Bends the Dicktator shaft through the vaginal or anal opening of the paired figure. Place it last in the graph.");
}

FText UAnimGraphNode_DTHShaftGuide::GetMenuCategory() const
{
	return LOCTEXT("Category", "DTH Character Studio");
}

namespace
{
	// Bump when the generated graph or the measurement changes.
	constexpr int32 GuideBuildVersion = 2;

	template <typename T>
	T* AddGraphNode(UEdGraph* Graph, int32 X, TFunctionRef<void(T*)> Setup)
	{
		FGraphNodeCreator<T> Creator(*Graph);
		T* Node = Creator.CreateNode(false);
		Node->NodePosX = X;
		Node->NodePosY = 0;
		Setup(Node);
		Creator.Finalize();
		return Node;
	}

	UEdGraphPin* PosePin(UEdGraphNode* Node, EEdGraphPinDirection Direction)
	{
		for (UEdGraphPin* Pin : Node->Pins)
		{
			if (Pin->Direction == Direction && UAnimationGraphSchema::IsPosePin(Pin->PinType)) return Pin;
		}
		return nullptr;
	}

	bool Connect(UEdGraph* Graph, UEdGraphNode* From, UEdGraphNode* To)
	{
		UEdGraphPin* Out = PosePin(From, EGPD_Output);
		UEdGraphPin* In = PosePin(To, EGPD_Input);
		return Out && In && Graph->GetSchema()->TryCreateConnection(Out, In);
	}

	bool BuildGraph(UAnimBlueprint* Blueprint, UClass* Inner, const FDTHShaftCalibration& Calibration)
	{
		UEdGraph* Graph = nullptr;
		for (UEdGraph* G : Blueprint->FunctionGraphs)
		{
			if (G && G->GetFName() == UEdGraphSchema_K2::GN_AnimGraph) Graph = G;
		}
		if (!Graph) return false;

		UAnimGraphNode_Root* Root = nullptr;
		const TArray<TObjectPtr<UEdGraphNode>> Existing = Graph->Nodes;
		for (UEdGraphNode* Node : Existing)
		{
			if (UAnimGraphNode_Root* R = Cast<UAnimGraphNode_Root>(Node)) Root = R;
			else Graph->RemoveNode(Node);
		}
		if (!Root) return false;
		Root->BreakAllNodeLinks();

		UEdGraphNode* Last = AddGraphNode<UAnimGraphNode_LinkedInputPose>(Graph, Root->NodePosX - 900, [](UAnimGraphNode_LinkedInputPose*) {});
		if (Inner)
		{
			UAnimGraphNode_LinkedAnimGraph* Linked = AddGraphNode<UAnimGraphNode_LinkedAnimGraph>(Graph, Root->NodePosX - 600, [Inner](UAnimGraphNode_LinkedAnimGraph* Node)
			{
				Node->Node.InstanceClass = Inner;
				// The function reference is protected, so it is set through reflection.
				FStructProperty* Prop = FindFProperty<FStructProperty>(Node->GetClass(), TEXT("FunctionReference"));
				if (!Prop) return;
				UClass* Target = FBlueprintEditorUtils::GetMostUpToDateClass(Inner);
				const FName Function = UEdGraphSchema_K2::GN_AnimGraph;
				FGuid Guid;
				FBlueprintEditorUtils::GetFunctionGuidFromClassByFieldName(Target, Function, Guid);
				Prop->ContainerPtrToValuePtr<FMemberReference>(Node)->SetExternalMember(Function, Target, Guid);
			});
			if (!Connect(Graph, Last, Linked)) return false;
			Last = Linked;
		}
		UEdGraphNode* Guide = AddGraphNode<UAnimGraphNode_DTHShaftGuide>(Graph, Root->NodePosX - 300, [&Calibration](UAnimGraphNode_DTHShaftGuide* Node) { Node->Node.Calibration = Calibration; });
		return Connect(Graph, Last, Guide) && Connect(Graph, Guide, Root);
	}

	// The guides are written without being asked for, so the editor says so
	// where it is seen. Nothing is shown without a window (commandlets, tests).
	void Notify(const FText& Text)
	{
		if (IsRunningCommandlet() || !FSlateApplication::IsInitialized()) return;
		FNotificationInfo Info(Text);
		Info.ExpireDuration = 8.f;
		FSlateNotificationManager::Get().AddNotification(Info);
	}

	bool SaveGuide(UPackage* Package, UObject* Asset)
	{
		const FString File = FPackageName::LongPackageNameToFilename(Package->GetName(), FPackageName::GetAssetPackageExtension());
		FSavePackageArgs Args;
		Args.TopLevelFlags = RF_Public | RF_Standalone;
		Args.SaveFlags = SAVE_NoError;
		if (UPackage::SavePackage(Package, Asset, *File, Args)) return true;
		UE_LOG(LogDTHInteractEditor, Warning, TEXT("Could not save %s. Save it by hand before packaging."), *File);
		Notify(FText::Format(LOCTEXT("GuideNotSaved", "DTH Character Studio Interact could not save {0}. Check it out or save it by hand before packaging."), FText::FromString(Package->GetName())));
		return false;
	}

	// The guides in the folder, and of those the ones no skeletal mesh of the
	// project maps to any more. Reads the registry only and loads nothing.
	void FindGuides(IAssetRegistry& Registry, TArray<FAssetData>& OutLive, TArray<FAssetData>& OutOrphaned)
	{
		TArray<FAssetData> Guides;
		Registry.GetAssetsByPath(FName(DTHInteract::GuideFolder), Guides, true);
		TArray<FAssetData> Meshes;
		Registry.GetAssetsByClass(USkeletalMesh::StaticClass()->GetClassPathName(), Meshes, true);
		DTHInteractEditor::SplitGuides(Guides, Meshes, OutLive, OutOrphaned);
	}

	IAssetRegistry& GetRegistry()
	{
		return FModuleManager::LoadModuleChecked<FAssetRegistryModule>("AssetRegistry").Get();
	}
}

void DTHInteractEditor::Notify(const FText& Text)
{
	::Notify(Text);
}

void DTHInteractEditor::SplitGuides(const TArray<FAssetData>& Guides, const TArray<FAssetData>& Meshes, TArray<FAssetData>& OutLive, TArray<FAssetData>& OutOrphaned)
{
	// A guide is found from its mesh, never the other way round, so every
	// mesh is asked for the name its guide would have.
	TSet<FName> Wanted;
	for (const FAssetData& Mesh : Meshes)
	{
		Wanted.Add(FName(*DTHInteract::GuidePackageName(Mesh.AssetName.ToString(), Mesh.GetObjectPathString())));
	}
	TSet<FName> Seen;
	for (const FAssetData& Guide : Guides)
	{
		if (!Guide.AssetName.ToString().StartsWith(TEXT("ABP_DTH_Guide_")) || Seen.Contains(Guide.PackageName)) continue;
		Seen.Add(Guide.PackageName);
		// No mesh at all means the registry could not be read, not that
		// every guide lost its mesh. Leaving a guide out of a cook by
		// mistake turns guidance off in the game, and offering it for
		// deletion would be worse, so the doubt keeps it.
		(Meshes.IsEmpty() || Wanted.Contains(Guide.PackageName) ? OutLive : OutOrphaned).Add(Guide);
	}
}

TArray<FAssetData> UDTHInteractEditorLibrary::FindOrphanedShaftGuides()
{
	TArray<FAssetData> Live, Orphaned;
	IAssetRegistry& Registry = GetRegistry();
	// Half a registry knows half the meshes, and every guide of the other
	// half would look orphaned.
	if (!Registry.IsLoadingAssets()) FindGuides(Registry, Live, Orphaned);
	return Orphaned;
}

int32 UDTHInteractEditorLibrary::CleanUpShaftGuides()
{
	if (!GEditor || IsRunningCommandlet()) return 0;
	if (GEditor->PlayWorld)
	{
		Notify(LOCTEXT("CleanUpInPlay", "Stop Play before cleaning up shaft guides."));
		return 0;
	}
	if (GetRegistry().IsLoadingAssets())
	{
		Notify(LOCTEXT("CleanUpLoading", "Unreal is still reading the project's assets. Clean up shaft guides when it is done."));
		return 0;
	}
	const TArray<FAssetData> Orphaned = FindOrphanedShaftGuides();
	if (Orphaned.IsEmpty())
	{
		Notify(LOCTEXT("CleanUpNothing", "Every shaft guide still belongs to a skeletal mesh. Nothing to clean up."));
		return 0;
	}
	// The editor's own delete dialog: it lists the guides and what still
	// refers to them, and deletes nothing until it is confirmed there.
	return ObjectTools::DeleteAssets(Orphaned, true);
}

float UDTHInteractEditorLibrary::MeasureShaftCircumference(USkeletalMesh* Mesh)
{
	if (!Mesh) return 0.f;
	const FReferenceSkeleton& Skeleton = Mesh->GetRefSkeleton();
	const TArray<int32> Chain = DTHInteract::ShaftChain(Skeleton);
	const FSkeletalMeshModel* Model = Mesh->GetImportedModel();
	if (Chain.Num() < 11 || !Model || Model->LODModels.Num() == 0) return 0.f;

	TArray<FVector> Joints;
	for (const int32 Bone : Chain) Joints.Add(FAnimationRuntime::GetComponentSpaceTransformRefPose(Skeleton, Bone).GetLocation());

	// Everything below the first shaft bone: the foreskin covers part of the
	// shaft, and the scrotum hangs off the bone above.
	const FSkeletalMeshLODModel& LOD = Model->LODModels[0];
	TArray<FVector> Positions;
	TArray<bool> OnShaft;
	Positions.SetNumZeroed(LOD.NumVertices);
	OnShaft.SetNumZeroed(LOD.NumVertices);
	for (const FSkelMeshSection& Section : LOD.Sections)
	{
		for (int32 I = 0; I < Section.SoftVertices.Num(); ++I)
		{
			const FSoftSkinVertex& V = Section.SoftVertices[I];
			const int32 Index = int32(Section.BaseVertexIndex) + I;
			if (!Positions.IsValidIndex(Index)) continue;
			int32 Best = 0;
			for (int32 K = 1; K < MAX_TOTAL_INFLUENCES; ++K)
			{
				if (V.InfluenceWeights[K] > V.InfluenceWeights[Best]) Best = K;
			}
			if (!Section.BoneMap.IsValidIndex(V.InfluenceBones[Best])) continue;
			const int32 Bone = Section.BoneMap[V.InfluenceBones[Best]];
			Positions[Index] = FVector(V.Position);
			OnShaft[Index] = Bone == Chain[0] || Skeleton.BoneIsChildOf(Bone, Chain[0]);
		}
	}
	const auto Core = [&Positions](uint32 I) { return DTHInteract::FVec(Positions[I].X, Positions[I].Y, Positions[I].Z); };
	std::vector<DTHInteract::FTri> Triangles;
	for (int32 I = 0; I + 2 < LOD.IndexBuffer.Num(); I += 3)
	{
		const uint32 A = LOD.IndexBuffer[I], B = LOD.IndexBuffer[I + 1], C = LOD.IndexBuffer[I + 2];
		if (!OnShaft.IsValidIndex(A) || !OnShaft.IsValidIndex(B) || !OnShaft.IsValidIndex(C)) continue;
		if (OnShaft[A] && OnShaft[B] && OnShaft[C]) Triangles.push_back({Core(A), Core(B), Core(C)});
	}

	// One cut in the middle of each segment from dk9_shaft_03 to dk9_shaft_10.
	// Nearer the body the skin blends into it, further out the glans begins.
	const double ShaftLength = FVector::Dist(Joints[0], Joints[9]);
	TArray<double> Cuts;
	for (int32 I = 2; I < 9; ++I)
	{
		const FVector Middle = (Joints[I] + Joints[I + 1]) * 0.5;
		const FVector Axis = Joints[I + 1] - Joints[I];
		const double Cut = DTHInteract::SectionCircumference(Triangles, {Middle.X, Middle.Y, Middle.Z}, {Axis.X, Axis.Y, Axis.Z}, ShaftLength * 0.5);
		if (Cut > 0) Cuts.Add(Cut);
	}
	if (Cuts.IsEmpty()) return 0.f;
	Cuts.Sort();
	return float(Cuts[Cuts.Num() / 2]);
}

UClass* UDTHInteractEditorLibrary::PrepareShaftGuide(USkeletalMesh* Mesh, bool bRebuild)
{
	if (!Mesh || !Mesh->GetSkeleton() || DTHInteract::ShaftChain(Mesh->GetRefSkeleton()).IsEmpty()) return nullptr;
	UClass* Inner = Mesh->GetPostProcessAnimBlueprint().Get();
	if (Inner && !IAnimClassInterface::GetFromClass(Inner))
	{
		UE_LOG(LogDTHInteractEditor, Warning, TEXT("%s has a native post-process class, which a shaft guide cannot wrap."), *Mesh->GetName());
		return nullptr;
	}

	const FString PackageName = DTHInteract::GuidePackageName(Mesh);
	const FString AssetName = FPackageName::GetShortName(PackageName);
	const FString ObjectPath = PackageName + TEXT(".") + AssetName;
	UAnimBlueprint* Blueprint = FindObject<UAnimBlueprint>(nullptr, *ObjectPath);
	if (!Blueprint && FPackageName::DoesPackageExist(PackageName)) Blueprint = LoadObject<UAnimBlueprint>(nullptr, *ObjectPath);

	if (Blueprint && Blueprint->GeneratedClass && !bRebuild)
	{
		const UDTHShaftGuideAnimInstance* Defaults = Cast<UDTHShaftGuideAnimInstance>(Blueprint->GeneratedClass->GetDefaultObject());
		if (Defaults && Defaults->BuildVersion == GuideBuildVersion && Defaults->InnerPostProcess.Get() == Inner && Blueprint->TargetSkeleton == Mesh->GetSkeleton())
		{
			return Blueprint->GeneratedClass;
		}
	}
	if (GEditor && GEditor->PlayWorld) return nullptr;

	UPackage* Package = Blueprint ? Blueprint->GetOutermost() : CreatePackage(*PackageName);
	const bool bCreated = !Blueprint;
	if (!Blueprint)
	{
		Blueprint = Cast<UAnimBlueprint>(FKismetEditorUtilities::CreateBlueprint(UDTHShaftGuideAnimInstance::StaticClass(), Package, FName(*AssetName), BPTYPE_Normal, UAnimBlueprint::StaticClass(), UBlueprintGeneratedClass::StaticClass()));
		if (!Blueprint) return nullptr;
		FAssetRegistryModule::AssetCreated(Blueprint);
	}
	Blueprint->bIsTemplate = false;
	Blueprint->TargetSkeleton = Mesh->GetSkeleton();
	for (UClass* Class : {Blueprint->GeneratedClass.Get(), Blueprint->SkeletonGeneratedClass.Get()})
	{
		if (UAnimBlueprintGeneratedClass* Generated = Cast<UAnimBlueprintGeneratedClass>(Class)) Generated->TargetSkeleton = Mesh->GetSkeleton();
	}

	FDTHShaftCalibration Calibration;
	if (const UAnimGraphNode_DTHShaftGuide* Old = DTHInteractEditor::FindGuideNode(Blueprint)) Calibration = Old->Node.Calibration;
	Calibration.MeasuredCircumference = UDTHInteractEditorLibrary::MeasureShaftCircumference(Mesh);
	if (!BuildGraph(Blueprint, Inner, Calibration))
	{
		UE_LOG(LogDTHInteractEditor, Error, TEXT("Could not build the shaft guide graph for %s."), *Mesh->GetName());
		return nullptr;
	}
	FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(Blueprint);
	FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::SkipGarbageCollection);
	UDTHShaftGuideAnimInstance* Defaults = Blueprint->GeneratedClass ? Cast<UDTHShaftGuideAnimInstance>(Blueprint->GeneratedClass->GetDefaultObject()) : nullptr;
	if (!Defaults || Blueprint->Status == BS_Error)
	{
		UE_LOG(LogDTHInteractEditor, Error, TEXT("The shaft guide for %s did not compile."), *Mesh->GetName());
		return nullptr;
	}
	Defaults->ShaftDiameter = 0.f;
	Defaults->InnerPostProcess = Inner;
	Defaults->BuildVersion = GuideBuildVersion;
	Package->MarkPackageDirty();
	if (SaveGuide(Package, Blueprint) && bCreated)
	{
		Notify(FText::Format(LOCTEXT("GuideCreated", "DTH Character Studio Interact created {0} for {1}. Add it to source control with the project."), FText::FromString(PackageName), FText::FromString(Mesh->GetName())));
	}
	UE_LOG(LogDTHInteractEditor, Log, TEXT("Prepared %s, shaft circumference %.3f cm."), *PackageName, Calibration.MeasuredCircumference);
	return Blueprint->GeneratedClass;
}

class FDTHInteractEditorModule : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		// The runtime loads guides by path, so nothing else pulls them into a cook.
		CookHandle = FGameDelegates::Get().GetModifyCookDelegate().AddLambda([](TConstArrayView<const ITargetPlatform*>, TArray<FName>& Packages, TArray<FName>&)
		{
			IAssetRegistry& Registry = GetRegistry();
			// The meshes decide which guides are still wanted, so the whole
			// registry has to be there, not only the guide folder.
			Registry.WaitForCompletion();
			Registry.ScanPathsSynchronous({FString(DTHInteract::GuideFolder)});
			TArray<FAssetData> Live, Orphaned;
			FindGuides(Registry, Live, Orphaned);
			for (const FAssetData& Guide : Live) Packages.AddUnique(Guide.PackageName);
			// A guide without a mesh would drag its skeleton and the old
			// post-process blueprint into the cook for nothing.
			for (const FAssetData& Guide : Orphaned)
			{
				UE_LOG(LogDTHInteractEditor, Warning, TEXT("%s is left out of the cook: no skeletal mesh in the project maps to it any more. Tools > Clean Up Shaft Guides in the editor lists it for deletion."), *Guide.PackageName.ToString());
			}
		});
		if (IsRunningCommandlet()) return;
		if (GIsEditor)
		{
			DTHInteractEditor::RegisterCalibrationDetails();
			UToolMenus::RegisterStartupCallback(FSimpleMulticastDelegate::FDelegate::CreateRaw(this, &FDTHInteractEditorModule::RegisterMenus));
		}
		TickHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FDTHInteractEditorModule::Tick), 2.f);
		PieHandle = FEditorDelegates::PreBeginPIE.AddLambda([this](bool) { Prepare(); });
	}

	virtual void ShutdownModule() override
	{
		FGameDelegates::Get().GetModifyCookDelegate().Remove(CookHandle);
		FTSTicker::GetCoreTicker().RemoveTicker(TickHandle);
		FEditorDelegates::PreBeginPIE.Remove(PieHandle);
		DTHInteractEditor::UnregisterCalibrationDetails();
		UToolMenus::UnRegisterStartupCallback(this);
		UToolMenus::UnregisterOwner(this);
	}

private:
	void RegisterMenus()
	{
		FToolMenuOwnerScoped Owner(this);
		UToolMenu* Menu = UToolMenus::Get()->ExtendMenu("LevelEditor.MainMenu.Tools");
		FToolMenuSection& Section = Menu->FindOrAddSection("DTHCharacterStudio", LOCTEXT("MenuSection", "DTH Character Studio"));
		Section.AddMenuEntry(
			"DTHCleanUpShaftGuides",
			LOCTEXT("CleanUpLabel", "Clean Up Shaft Guides..."),
			LOCTEXT("CleanUpTooltip", "Lists the generated shaft guides whose skeletal mesh was renamed, moved or deleted, and asks before it deletes any of them."),
			FSlateIcon(),
			FUIAction(FExecuteAction::CreateLambda([] { UDTHInteractEditorLibrary::CleanUpShaftGuides(); })));
	}

	bool Tick(float)
	{
		Prepare();
		return true;
	}

	void Prepare()
	{
		if (!GEditor || GEditor->PlayWorld) return;
		ReportOrphans();
		if (!GetDefault<UDTHInteractSettings>()->bAutoPrepare) return;
		UWorld* World = GEditor->GetEditorWorldContext().World();
		if (!World) return;

		TSet<USkeletalMesh*> Shafts;
		bool bAnyOpening = false;
		for (TObjectIterator<USkeletalMeshComponent> It; It; ++It)
		{
			if (!IsValid(*It) || It->GetWorld() != World) continue;
			USkeletalMesh* Mesh = It->GetSkeletalMeshAsset();
			if (!Mesh) continue;
			if (DTHInteract::HasShaft(Mesh))
			{
				const AActor* Owner = It->GetOwner();
				const UDTHInteractComponent* Component = Owner ? Owner->FindComponentByClass<UDTHInteractComponent>() : nullptr;
				if (!Component || !Component->bDicktatorReceives) Shafts.Add(Mesh);
				else if (!bAnyOpening) bAnyOpening = !DTHInteract::FindOpenings(Mesh).IsEmpty();
			}
			else if (!bAnyOpening) bAnyOpening = DTHInteract::HasOpening(Mesh);
		}
		// A project that only shows Dicktator figures, none of them receiving,
		// gets no generated assets.
		if (!bAnyOpening) return;
		for (USkeletalMesh* Mesh : Shafts)
		{
			const FString Key = Mesh->GetPathName() + TEXT("|") + GetPathNameSafe(Mesh->GetPostProcessAnimBlueprint().Get());
			if (Done.Contains(Key)) continue;
			Done.Add(Key);
			UDTHInteractEditorLibrary::PrepareShaftGuide(Mesh, false);
		}
	}

	// Once a session, as soon as the asset registry has read the project:
	// name the guides whose mesh is gone, and say where they can be cleaned
	// up. They are never deleted from here.
	void ReportOrphans()
	{
		if (bOrphansReported) return;
		IAssetRegistry& Registry = GetRegistry();
		if (Registry.IsLoadingAssets()) return;
		bOrphansReported = true;
		TArray<FAssetData> Live, Orphaned;
		FindGuides(Registry, Live, Orphaned);
		for (const FAssetData& Guide : Orphaned)
		{
			UE_LOG(LogDTHInteractEditor, Warning, TEXT("%s belongs to no skeletal mesh in the project any more. It is left out of cooks. Tools > Clean Up Shaft Guides lists it for deletion."), *Guide.PackageName.ToString());
		}
		if (!Orphaned.IsEmpty())
		{
			Notify(FText::Format(LOCTEXT("OrphansFound", "{0} {0}|plural(one=shaft guide belongs,other=shaft guides belong) to no skeletal mesh any more. Tools > Clean Up Shaft Guides lists them."), FText::AsNumber(Orphaned.Num())));
		}
	}

	bool bOrphansReported = false;
	FDelegateHandle CookHandle;
	FDelegateHandle PieHandle;
	FTSTicker::FDelegateHandle TickHandle;
	TSet<FString> Done;
};

IMPLEMENT_MODULE(FDTHInteractEditorModule, DTHInteractEditor)

#undef LOCTEXT_NAMESPACE
