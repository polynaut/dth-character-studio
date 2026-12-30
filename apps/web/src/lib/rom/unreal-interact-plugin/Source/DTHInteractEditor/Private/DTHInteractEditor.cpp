#include "AnimGraphNode_DTHShaftGuide.h"
#include "DTHInteractEditorLibrary.h"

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
#include "EdGraphSchema_K2.h"
#include "Editor.h"
#include "Engine/MemberReference.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "GameDelegates.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "Misc/PackageName.h"
#include "Modules/ModuleManager.h"
#include "Rendering/SkeletalMeshLODModel.h"
#include "Rendering/SkeletalMeshModel.h"
#include "UObject/Package.h"
#include "UObject/SavePackage.h"
#include "UObject/UObjectIterator.h"

#define LOCTEXT_NAMESPACE "DTHInteractEditor"

DEFINE_LOG_CATEGORY_STATIC(LogDTHInteractEditor, Log, All);

FText UAnimGraphNode_DTHShaftGuide::GetNodeTitle(ENodeTitleType::Type) const
{
	return LOCTEXT("Title", "DTH Shaft Guide");
}

FText UAnimGraphNode_DTHShaftGuide::GetTooltipText() const
{
	return LOCTEXT("Tooltip", "Bends the Dicktator shaft through the opening of the paired Golden Palace figure. Place it last in the graph.");
}

FText UAnimGraphNode_DTHShaftGuide::GetMenuCategory() const
{
	return LOCTEXT("Category", "DTH Character Studio");
}

namespace
{
	// Bump when the generated graph or the measurement changes.
	constexpr int32 GuideBuildVersion = 1;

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

	bool BuildGraph(UAnimBlueprint* Blueprint, UClass* Inner)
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
		UEdGraphNode* Guide = AddGraphNode<UAnimGraphNode_DTHShaftGuide>(Graph, Root->NodePosX - 300, [](UAnimGraphNode_DTHShaftGuide*) {});
		return Connect(Graph, Last, Guide) && Connect(Graph, Guide, Root);
	}

	void SaveGuide(UPackage* Package, UObject* Asset)
	{
		const FString File = FPackageName::LongPackageNameToFilename(Package->GetName(), FPackageName::GetAssetPackageExtension());
		FSavePackageArgs Args;
		Args.TopLevelFlags = RF_Public | RF_Standalone;
		Args.SaveFlags = SAVE_NoError;
		if (!UPackage::SavePackage(Package, Asset, *File, Args))
		{
			UE_LOG(LogDTHInteractEditor, Warning, TEXT("Could not save %s. Save it by hand before packaging."), *File);
		}
	}
}

float UDTHInteractEditorLibrary::MeasureShaftDiameter(USkeletalMesh* Mesh)
{
	if (!Mesh) return 0.f;
	const FReferenceSkeleton& Skeleton = Mesh->GetRefSkeleton();
	const TArray<int32> Chain = DTHInteract::ShaftChain(Skeleton);
	const FSkeletalMeshModel* Model = Mesh->GetImportedModel();
	if (Chain.Num() < 2 || !Model || Model->LODModels.Num() == 0) return 0.f;

	TArray<FVector> Joints;
	TMap<int32, int32> Segment;
	for (int32 I = 0; I < Chain.Num(); ++I)
	{
		Joints.Add(FAnimationRuntime::GetComponentSpaceTransformRefPose(Skeleton, Chain[I]).GetLocation());
		if (I + 1 < Chain.Num()) Segment.Add(Chain[I], I);
	}
	const int32 Glans = Skeleton.FindBoneIndex(TEXT("dk9_glans"));
	if (Glans != INDEX_NONE) Joints.Last() = FAnimationRuntime::GetComponentSpaceTransformRefPose(Skeleton, Glans).GetLocation();

	TArray<double> Radii;
	for (const FSkelMeshSection& Section : Model->LODModels[0].Sections)
	{
		for (const FSoftSkinVertex& V : Section.SoftVertices)
		{
			int32 Best = 0;
			for (int32 K = 1; K < MAX_TOTAL_INFLUENCES; ++K)
			{
				if (V.InfluenceWeights[K] > V.InfluenceWeights[Best]) Best = K;
			}
			if (!Section.BoneMap.IsValidIndex(V.InfluenceBones[Best])) continue;
			const int32* I = Segment.Find(Section.BoneMap[V.InfluenceBones[Best]]);
			if (!I) continue;
			const FVector Axis = (Joints[*I + 1] - Joints[*I]).GetSafeNormal();
			if (Axis.IsZero()) continue;
			const FVector D = FVector(V.Position) - Joints[*I];
			const double Radius = (D - Axis * FVector::DotProduct(D, Axis)).Size();
			if (Radius <= 6.0) Radii.Add(Radius);
		}
	}
	if (Radii.IsEmpty()) return 0.f;
	Radii.Sort();
	return float(Radii[Radii.Num() / 2] * 2.0);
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

	if (!BuildGraph(Blueprint, Inner))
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
	Defaults->ShaftDiameter = MeasureShaftDiameter(Mesh);
	Defaults->InnerPostProcess = Inner;
	Defaults->BuildVersion = GuideBuildVersion;
	Package->MarkPackageDirty();
	SaveGuide(Package, Blueprint);
	UE_LOG(LogDTHInteractEditor, Log, TEXT("Prepared %s, shaft diameter %.3f cm."), *PackageName, Defaults->ShaftDiameter);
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
			IAssetRegistry& Registry = FModuleManager::LoadModuleChecked<FAssetRegistryModule>("AssetRegistry").Get();
			Registry.ScanPathsSynchronous({FString(DTHInteract::GuideFolder)});
			TArray<FAssetData> Assets;
			Registry.GetAssetsByPath(FName(DTHInteract::GuideFolder), Assets, true);
			for (const FAssetData& Asset : Assets)
			{
				if (Asset.AssetName.ToString().StartsWith(TEXT("ABP_DTH_Guide_"))) Packages.AddUnique(Asset.PackageName);
			}
		});
		if (IsRunningCommandlet()) return;
		TickHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FDTHInteractEditorModule::Tick), 2.f);
		PieHandle = FEditorDelegates::PreBeginPIE.AddLambda([this](bool) { Prepare(); });
	}

	virtual void ShutdownModule() override
	{
		FGameDelegates::Get().GetModifyCookDelegate().Remove(CookHandle);
		FTSTicker::GetCoreTicker().RemoveTicker(TickHandle);
		FEditorDelegates::PreBeginPIE.Remove(PieHandle);
	}

private:
	bool Tick(float)
	{
		Prepare();
		return true;
	}

	void Prepare()
	{
		if (!GEditor || GEditor->PlayWorld || !GetDefault<UDTHInteractSettings>()->bAutoPrepare) return;
		UWorld* World = GEditor->GetEditorWorldContext().World();
		if (!World) return;

		TSet<USkeletalMesh*> Shafts;
		bool bAnyOpening = false;
		for (TObjectIterator<USkeletalMeshComponent> It; It; ++It)
		{
			if (!IsValid(*It) || It->GetWorld() != World) continue;
			USkeletalMesh* Mesh = It->GetSkeletalMeshAsset();
			if (!Mesh) continue;
			if (DTHInteract::HasShaft(Mesh)) Shafts.Add(Mesh);
			else if (!bAnyOpening) bAnyOpening = DTHInteract::HasOpening(Mesh);
		}
		// A project that only shows Dicktator figures gets no generated assets.
		if (!bAnyOpening) return;
		for (USkeletalMesh* Mesh : Shafts)
		{
			const FString Key = Mesh->GetPathName() + TEXT("|") + GetPathNameSafe(Mesh->GetPostProcessAnimBlueprint().Get());
			if (Done.Contains(Key)) continue;
			Done.Add(Key);
			UDTHInteractEditorLibrary::PrepareShaftGuide(Mesh, false);
		}
	}

	FDelegateHandle CookHandle;
	FDelegateHandle PieHandle;
	FTSTicker::FDelegateHandle TickHandle;
	TSet<FString> Done;
};

IMPLEMENT_MODULE(FDTHInteractEditorModule, DTHInteractEditor)

#undef LOCTEXT_NAMESPACE
