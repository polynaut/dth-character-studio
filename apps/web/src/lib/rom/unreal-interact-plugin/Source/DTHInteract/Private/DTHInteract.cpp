#include "DTHInteract.h"

#include "AnimNode_DTHShaftGuide.h"
#include "Animation/AnimClassInterface.h"
#include "Animation/AnimSingleNodeInstance.h"
#include "Components/SkeletalMeshComponent.h"
#include "DTHInteractCore.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "Misc/Crc.h"
#include "Misc/PackageName.h"
#include "Modules/ModuleManager.h"
#include "ReferenceSkeleton.h"
#include "UObject/UObjectIterator.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, DTHInteract)
DEFINE_LOG_CATEGORY(LogDTHInteract);

namespace DTHInteract
{
	const FName TipBone(TEXT("dk9_glans_tip"));
	const TCHAR* GuideFolder = TEXT("/Game/DTHCharacterStudioInteract");
	static const FName ScaleBone(TEXT("dk9_shaft_07"));

	static FVec ToCore(const FVector& V) { return FVec(V.X, V.Y, V.Z); }

	static FContactSettings ContactSettings()
	{
		const UDTHInteractSettings* S = GetDefault<UDTHInteractSettings>();
		FContactSettings C;
		C.PairDistance = S->PairDistance;
		C.ApproachDistance = S->ApproachDistance;
		C.FullOpenCircumference = S->FullOpenCircumference;
		C.AnalFullOpenCircumference = S->AnalFullOpenCircumference;
		return C;
	}

	static DTHInteract::ETargetOpening ToCoreOpening(EDTHTargetOpening Opening)
	{
		if (Opening == EDTHTargetOpening::Anal) return DTHInteract::ETargetOpening::Anal;
		if (Opening == EDTHTargetOpening::Vaginal) return DTHInteract::ETargetOpening::Vaginal;
		return DTHInteract::ETargetOpening::ProjectDefault;
	}

	TArray<FOpeningDef> FindOpenings(const USkeletalMesh* Mesh)
	{
		// Measured on one Golden Palace and one Dicktator export: rectum_01
		// sits at the entrance and the canal follows the straight chain to
		// rectum_07. The local axes of those bones differ between the two.
		static const FOpeningDef Known[] = {
			{FName(TEXT("gp9_vagina")), NAME_None, FName(TEXT("genVaginaOpen")), false},
			{FName(TEXT("gp9_rectum_01")), FName(TEXT("gp9_rectum_07")), FName(TEXT("genAnusOpen")), true},
			{FName(TEXT("dk9_rectum_01")), FName(TEXT("dk9_rectum_07")), FName(TEXT("dk9AnusOpen")), true},
		};
		TArray<FOpeningDef> Found;
		if (!Mesh) return Found;
		const FReferenceSkeleton& Skeleton = Mesh->GetRefSkeleton();
		for (const FOpeningDef& Def : Known)
		{
			if (Skeleton.FindBoneIndex(Def.Bone) == INDEX_NONE) continue;
			if (!Def.EndBone.IsNone() && Skeleton.FindBoneIndex(Def.EndBone) == INDEX_NONE) continue;
			if (Mesh->FindMorphTarget(Def.Morph)) Found.Add(Def);
		}
		return Found;
	}

	bool HasOpening(const USkeletalMesh* Mesh)
	{
		if (!Mesh) return false;
		bool bHasVaginal = false, bHasAnal = false;
		for (const FOpeningDef& Def : FindOpenings(Mesh))
		{
			if (Def.bAnal) bHasAnal = true;
			else bHasVaginal = true;
		}
		return FigureRole(HasShaft(Mesh), bHasVaginal, bHasAnal, false) == EFigureRole::Opening;
	}

	bool HasShaft(const USkeletalMesh* Mesh)
	{
		return Mesh && Mesh->GetRefSkeleton().FindBoneIndex(TipBone) != INDEX_NONE;
	}

	TArray<int32> ShaftChain(const FReferenceSkeleton& Skeleton)
	{
		TArray<int32> Chain;
		for (int32 I = 1; I <= 10; ++I)
		{
			const int32 Bone = Skeleton.FindBoneIndex(FName(*FString::Printf(TEXT("dk9_shaft_%02d"), I)));
			if (Bone == INDEX_NONE) return {};
			Chain.Add(Bone);
		}
		const int32 Tip = Skeleton.FindBoneIndex(TipBone);
		if (Tip == INDEX_NONE) return {};
		Chain.Add(Tip);
		for (int32 I = 1; I < Chain.Num(); ++I)
		{
			if (!Skeleton.BoneIsChildOf(Chain[I], Chain[I - 1])) return {};
		}
		return Chain;
	}

	FString GuidePackageName(const FString& MeshName, const FString& MeshPath)
	{
		FString Token = MeshName;
		for (TCHAR& C : Token)
		{
			if (!FChar::IsAlnum(C) || C > 127) C = TEXT('_');
		}
		const uint32 Hash = FCrc::StrCrc32(*MeshPath.ToLower());
		return FString::Printf(TEXT("%s/ABP_DTH_Guide_%s_%08x"), GuideFolder, *Token, Hash);
	}

	FString GuidePackageName(const USkeletalMesh* Mesh)
	{
		return GuidePackageName(Mesh->GetName(), Mesh->GetPathName());
	}

	FDTHShaftCalibration FindCalibration(const UAnimInstance* Instance)
	{
		const IAnimClassInterface* Class = Instance ? IAnimClassInterface::GetFromClass(Instance->GetClass()) : nullptr;
		if (!Class) return {};
		for (const FStructProperty* Property : Class->GetAnimNodeProperties())
		{
			if (!Property || !Property->Struct || !Property->Struct->IsChildOf(FAnimNode_DTHShaftGuide::StaticStruct())) continue;
			const FDTHShaftCalibration& Found = Property->ContainerPtrToValuePtr<FAnimNode_DTHShaftGuide>(Instance)->Calibration;
			if (Found.Effective() > 0.f) return Found;
		}
		return {};
	}

	// What the guide node of a graph the mesh runs by itself holds.
	static float OwnCalibration(const USkeletalMeshComponent* Mesh)
	{
		float Found = FindCalibration(Mesh->GetAnimInstance()).Effective();
		if (Found <= 0.f) Found = FindCalibration(Mesh->GetPostProcessInstance()).Effective();
		if (Found > 0.f) return Found;
		for (const UAnimInstance* Linked : Mesh->GetLinkedAnimInstances())
		{
			Found = FindCalibration(Linked).Effective();
			if (Found > 0.f) return Found;
		}
		return 0.f;
	}

	static bool GraphHasGuideNode(const UAnimInstance* Instance)
	{
		const IAnimClassInterface* Class = Instance ? IAnimClassInterface::GetFromClass(Instance->GetClass()) : nullptr;
		if (!Class) return false;
		for (const FStructProperty* Property : Class->GetAnimNodeProperties())
		{
			if (Property && Property->Struct && Property->Struct->IsChildOf(FAnimNode_DTHShaftGuide::StaticStruct())) return true;
		}
		return false;
	}

	// A graph the mesh runs by itself already holds a DTH Shaft Guide node.
	// The generated guide on top of it would guide the shaft twice.
	static bool RunsOwnGuide(const USkeletalMeshComponent* Mesh)
	{
		if (GraphHasGuideNode(Mesh->GetAnimInstance()) || GraphHasGuideNode(Mesh->GetPostProcessInstance())) return true;
		for (const UAnimInstance* Linked : Mesh->GetLinkedAnimInstances())
		{
			if (GraphHasGuideNode(Linked)) return true;
		}
		return false;
	}

	// A already ticks after B: it is attached below B (the engine orders an
	// attached component after its parent), or it was told to wait for B.
	static bool TicksAfter(const USkeletalMeshComponent* A, const USkeletalMeshComponent* B)
	{
		if (A->IsAttachedTo(B)) return true;
		for (const FTickPrerequisite& Prerequisite : A->PrimaryComponentTick.GetPrerequisites())
		{
			if (Prerequisite.PrerequisiteObject.Get() == B) return true;
		}
		return false;
	}

	static TSubclassOf<UAnimInstance> LoadGuideClass(const USkeletalMesh* Mesh)
	{
		const FString Package = GuidePackageName(Mesh);
		if (!FPackageName::DoesPackageExist(Package) && !FindPackage(nullptr, *Package)) return nullptr;
		const FString Path = FString::Printf(TEXT("%s.%s_C"), *Package, *FPackageName::GetShortName(Package));
		return LoadClass<UDTHShaftGuideAnimInstance>(nullptr, *Path, nullptr, LOAD_NoWarn | LOAD_Quiet);
	}

	// Swaps the post-process class and keeps a single-node clip where it was.
	static void SwapPostProcess(USkeletalMeshComponent* Mesh, TSubclassOf<UAnimInstance> Class)
	{
		UAnimSingleNodeInstance* Single = Mesh->GetSingleNodeInstance();
		UAnimationAsset* Clip = Single ? Single->GetAnimationAsset() : nullptr;
		const bool bPlaying = Clip && Single->IsPlaying();
		const bool bLooping = Clip && Single->IsLooping();
		const float Rate = Clip ? Single->GetPlayRate() : 1.f;
		const float Time = Clip ? Single->GetCurrentTime() : 0.f;

		Mesh->SetOverridePostProcessAnimBP(Class, false);
		Mesh->InitializeAnimScriptInstance(false);

		Single = Mesh->GetSingleNodeInstance();
		if (Clip && Single)
		{
			if (Single->GetAnimationAsset() != Clip) Single->SetAnimationAsset(Clip, bLooping, Rate);
			Single->SetLooping(bLooping);
			Single->SetPlayRate(Rate);
			Single->SetPosition(Time, false);
			Single->SetPlaying(bPlaying);
		}
	}
}

UDTHInteractComponent::UDTHInteractComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
}

UDTHInteractComponent* UDTHInteractComponent::FindFor(const USkeletalMeshComponent* InMesh)
{
	const AActor* Owner = InMesh ? InMesh->GetOwner() : nullptr;
	if (!Owner) return nullptr;
	UDTHInteractComponent* Auto = nullptr;
	TInlineComponentArray<UDTHInteractComponent*> Found(Owner);
	for (UDTHInteractComponent* C : Found)
	{
		if (C->bRetired || C->Mesh.Get() != InMesh) continue;
		// A component the user can see in Details wins over the hidden one.
		if (!C->bAutoAttached) return C;
		Auto = C;
	}
	return Auto;
}

void UDTHInteractComponent::RetireAuto()
{
	if (!bAutoAttached || bRetired) return;
	bRetired = true;
	SetPartner(nullptr);
	ReleaseMorphs();
	DetachGuide();
	Mesh.Reset();
	BoundAsset.Reset();
	bOpening = bShaft = false;
	DestroyComponent();
}

void UDTHInteractComponent::BeginPlay()
{
	Super::BeginPlay();
	Bind();
	if (UDTHInteractSubsystem* Sub = GetWorld()->GetSubsystem<UDTHInteractSubsystem>()) Sub->Register(this);
}

void UDTHInteractComponent::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UDTHInteractSubsystem* Sub = GetWorld()->GetSubsystem<UDTHInteractSubsystem>()) Sub->Unregister(this);
	SetPartner(nullptr);
	ReleaseMorphs();
	if (Reason == EEndPlayReason::Destroyed || Reason == EEndPlayReason::RemovedFromWorld) DetachGuide();
	Super::EndPlay(Reason);
}

bool UDTHInteractComponent::Bind()
{
	if (bRetired) return false;
	if (Mesh.IsValid() && BoundAsset.IsValid() && Mesh->GetSkeletalMeshAsset() == BoundAsset.Get() && bBoundReceives == bDicktatorReceives) return true;

	SetPartner(nullptr);
	ReleaseMorphs();
	DetachGuide();
	Openings.Reset();
	Active = INDEX_NONE;
	ActiveOpening = EDTHOpening::None;
	bBoundReceives = bDicktatorReceives;
	GuideWeight = Depth = LateralOffset = ShaftCircumference = 0.f;
	Mesh.Reset();
	BoundAsset.Reset();
	GuideClass = nullptr;
	bOpening = bShaft = bGuideTried = bHasAnimatedTip = false;
	GuideCircumference = 0.f;
	GuideInput = FDTHGuideInput();

	AActor* Owner = GetOwner();
	if (!Owner) return false;
	TInlineComponentArray<USkeletalMeshComponent*> Meshes(Owner);
	for (USkeletalMeshComponent* Candidate : Meshes)
	{
		if (Candidate->LeaderPoseComponent.IsValid()) continue;
		if (UDTHInteractComponent* Holder = FindFor(Candidate))
		{
			if (Holder == this) return true;
			// The hidden auto component gives the mesh to one added by hand.
			if (bAutoAttached || !Holder->bAutoAttached) continue;
			Holder->RetireAuto();
		}
		USkeletalMesh* Asset = Candidate->GetSkeletalMeshAsset();
		TArray<DTHInteract::FOpeningDef> Found = DTHInteract::FindOpenings(Asset);
		bool bHasVaginal = false, bHasAnal = false;
		for (const DTHInteract::FOpeningDef& Def : Found)
		{
			if (Def.bAnal) bHasAnal = true;
			else bHasVaginal = true;
		}
		const DTHInteract::EFigureRole Role = DTHInteract::FigureRole(DTHInteract::HasShaft(Asset), bHasVaginal, bHasAnal, bDicktatorReceives);
		const bool bIsShaft = Role == DTHInteract::EFigureRole::Shaft;
		const bool bIsOpening = Role == DTHInteract::EFigureRole::Opening;
		if (!bIsOpening && !bIsShaft) continue;
		if (bIsOpening)
		{
			for (const DTHInteract::FOpeningDef& Def : Found) Openings.AddDefaulted_GetRef().Def = Def;
		}
		Mesh = Candidate;
		BoundAsset = Asset;
		bOpening = bIsOpening;
		bShaft = bIsShaft;
		if (bShaft)
		{
			GuideClass = DTHInteract::LoadGuideClass(Asset);
			if (GuideClass)
			{
				const UDTHShaftGuideAnimInstance* Defaults = GuideClass->GetDefaultObject<UDTHShaftGuideAnimInstance>();
				GuideCircumference = DTHInteract::FindCalibration(Defaults).Effective();
				if (GuideCircumference <= 0.f) GuideCircumference = Defaults->ShaftDiameter * UE_PI;
			}
			else
			{
				UE_LOG(LogDTHInteract, Warning, TEXT("No shaft guide for %s. Open a level with this figure in the editor once, or add the DTH Shaft Guide node to its anim blueprint."), *Asset->GetName());
			}
		}
		bWarnedBind = false;
		return true;
	}
	return false;
}

void UDTHInteractComponent::WarnBindFailure()
{
	if (bWarnedBind || Mesh.IsValid()) return;
	bWarnedBind = true;
	if (bDicktatorReceives)
	{
		UE_LOG(LogDTHInteract, Warning, TEXT("%s has Dicktator Receives on, but no mesh on that actor has dk9_rectum_01, dk9_rectum_07 and dk9AnusOpen."), *GetNameSafe(GetOwner()));
		return;
	}
	UE_LOG(LogDTHInteract, Warning, TEXT("%s has a DTH Interact component that found no shaft or opening to bind."), *GetNameSafe(GetOwner()));
}

void UDTHInteractComponent::WarnMissingOpening(const UDTHInteractComponent* Shaft)
{
	if (bWarnedOpening || !bOpening) return;
	bWarnedOpening = true;
	const EDTHTargetOpening Wanted = WantedOpening(Shaft);
	UE_LOG(LogDTHInteract, Warning, TEXT("%s has no %s opening, so it does not pair. Set Target Opening to one this mesh has."), *GetNameSafe(GetOwner()), Wanted == EDTHTargetOpening::Anal ? TEXT("anal") : TEXT("vaginal"));
}

bool UDTHInteractComponent::HasOpeningNear(const FVector& Tip, double Limit) const
{
	if (!Mesh.IsValid()) return false;
	for (const FDTHOpeningState& Opening : Openings)
	{
		if (FVector::Dist(Mesh->GetSocketLocation(Opening.Def.Bone), Tip) <= Limit) return true;
	}
	return false;
}

void UDTHInteractComponent::AttachGuide()
{
	USkeletalMeshComponent* M = Mesh.Get();
	if (!M || !GuideClass || bGuideTried || !bGuideShaft) return;
	bGuideTried = true;
	const USkeletalMesh* Asset = M->GetSkeletalMeshAsset();
	// Respect a post-process the user disabled or replaced on this component.
	if (!Asset || M->GetDisablePostProcessBlueprint()) return;
	const TSubclassOf<UAnimInstance> Current = M->GetPostProcessAnimBPClassToBeUsed();
	const UDTHShaftGuideAnimInstance* Defaults = GuideClass->GetDefaultObject<UDTHShaftGuideAnimInstance>();
	if (Current != Defaults->InnerPostProcess)
	{
		UE_LOG(LogDTHInteract, Warning, TEXT("%s runs another post-process than its shaft guide was built for. Shaft guidance stays off."), *GetNameSafe(GetOwner()));
		return;
	}
	if (DTHInteract::RunsOwnGuide(M))
	{
		UE_LOG(LogDTHInteract, Log, TEXT("%s has a DTH Shaft Guide node in its own graph. The generated guide stays off."), *GetNameSafe(GetOwner()));
		return;
	}
	DTHInteract::SwapPostProcess(M, GuideClass);
	bGuideAttached = true;
}

void UDTHInteractComponent::DetachGuide()
{
	if (!bGuideAttached) return;
	bGuideAttached = false;
	USkeletalMeshComponent* M = Mesh.Get();
	if (M && M->IsRegistered() && M->GetPostProcessAnimBPClassToBeUsed() == GuideClass) DTHInteract::SwapPostProcess(M, nullptr);
}

void UDTHInteractComponent::SetPartner(UDTHInteractComponent* InPartner)
{
	if (Partner == InPartner) return;
	if (Partner)
	{
		UDTHInteractComponent* Old = Partner;
		Partner = nullptr;
		Old->Partner = nullptr;
		Active = Old->Active = INDEX_NONE;
		ActiveOpening = Old->ActiveOpening = EDTHOpening::None;
		UDTHInteractComponent* Shaft = bShaft ? this : Old;
		UDTHInteractComponent* Opening = bShaft ? Old : this;
		// Only an order this pair set up is taken back, never one the level has.
		if (Shaft->bOrdered && Shaft->Mesh.IsValid() && Opening->Mesh.IsValid()) Shaft->Mesh->RemoveTickPrerequisiteComponent(Opening->Mesh.Get());
		Shaft->bOrdered = false;
	}
	if (InPartner)
	{
		InPartner->SetPartner(nullptr);
		Partner = InPartner;
		InPartner->Partner = this;
		UDTHInteractComponent* Receiver = bShaft ? InPartner : this;
		Receiver->ChooseOpening();
		UDTHInteractComponent* Shaft = bShaft ? this : InPartner;
		Shaft->OrderAfterPartner();
	}
}

void UDTHInteractComponent::OrderAfterPartner()
{
	USkeletalMeshComponent* Shaft = Mesh.Get();
	USkeletalMeshComponent* Opening = IsValid(Partner) ? Partner->Mesh.Get() : nullptr;
	if (!bShaft || !Shaft || !Opening) return;
	if (DTHInteract::TicksAfter(Opening, Shaft))
	{
		// The opening figure already waits for the shaft figure, for example
		// because it is attached to it. Waiting the other way round as well
		// is a tick cycle, which the engine reports every frame and then
		// breaks at a place of its choosing. The guide reads the opening one
		// frame late instead.
		if (bOrdered)
		{
			bOrdered = false;
			Shaft->RemoveTickPrerequisiteComponent(Opening);
		}
		return;
	}
	// The opening moves first, so the guide reads its pose of the same frame.
	if (!bOrdered && !DTHInteract::TicksAfter(Shaft, Opening))
	{
		Shaft->AddTickPrerequisiteComponent(Opening);
		bOrdered = true;
	}
}

void UDTHInteractComponent::GetOpeningAt(int32 Index, FVector& OutLocation, FVector& OutInward) const
{
	const DTHInteract::FOpeningDef& Def = Openings[Index].Def;
	const FTransform T = Mesh->GetSocketTransform(Def.Bone, RTS_World);
	OutLocation = T.GetLocation();
	// Local +Z is the inward axis of the posed gp9_vagina bone (measured in UE 5.8).
	OutInward = Def.EndBone.IsNone() ? T.GetRotation().GetAxisZ() : (Mesh->GetSocketLocation(Def.EndBone) - OutLocation).GetSafeNormal();
}

void UDTHInteractComponent::GetOpening(FVector& OutLocation, FVector& OutInward) const
{
	if (Openings.IsValidIndex(Active)) GetOpeningAt(Active, OutLocation, OutInward);
}

FVector UDTHInteractComponent::AnchorLocation() const
{
	// Pair on the animated tip, so guidance cannot hold a pair together by itself.
	if (bHasAnimatedTip) return Mesh->GetComponentTransform().TransformPosition(AnimatedTip);
	return Mesh->GetSocketLocation(DTHInteract::TipBone);
}

EDTHTargetOpening UDTHInteractComponent::WantedOpening(const UDTHInteractComponent* Shaft) const
{
	const DTHInteract::ETargetOpening Resolved = DTHInteract::ResolveTargetOpening(
		DTHInteract::ToCoreOpening(TargetOpening),
		DTHInteract::ToCoreOpening(Shaft ? Shaft->TargetOpening : EDTHTargetOpening::ProjectDefault),
		DTHInteract::ToCoreOpening(GetDefault<UDTHInteractSettings>()->DefaultTargetOpening));
	return Resolved == DTHInteract::ETargetOpening::Anal ? EDTHTargetOpening::Anal : EDTHTargetOpening::Vaginal;
}

bool UDTHInteractComponent::Allows(int32 Index, EDTHTargetOpening Wanted) const
{
	if (!Openings.IsValidIndex(Index)) return false;
	if (Wanted == EDTHTargetOpening::Anal) return Openings[Index].Def.bAnal;
	return !Openings[Index].Def.bAnal;
}

double UDTHInteractComponent::PairGap(const UDTHInteractComponent* Shaft, const FVector& Tip) const
{
	const EDTHTargetOpening Wanted = WantedOpening(Shaft);
	double Best = -1.0;
	for (int32 I = 0; I < Openings.Num(); ++I)
	{
		if (!Allows(I, Wanted)) continue;
		const double Gap = FVector::Dist(Mesh->GetSocketLocation(Openings[I].Def.Bone), Tip);
		if (Best < 0.0 || Gap < Best) Best = Gap;
	}
	return Best;
}

void UDTHInteractComponent::ChooseOpening()
{
	if (!bOpening || !Mesh.IsValid() || !IsValid(Partner) || !Partner->Mesh.IsValid()) return;
	const EDTHTargetOpening Wanted = WantedOpening(Partner);
	// The clip does not decide. Vaginal unless a figure or the project says Anal.
	Active = INDEX_NONE;
	for (int32 I = 0; I < Openings.Num(); ++I)
	{
		if (Allows(I, Wanted))
		{
			Active = I;
			break;
		}
	}
	ActiveOpening = Active == INDEX_NONE ? EDTHOpening::None : (Openings[Active].Def.bAnal ? EDTHOpening::Anal : EDTHOpening::Vaginal);
	Partner->ActiveOpening = ActiveOpening;
	if (Active != INDEX_NONE) bWarnedOpening = false;
}

float UDTHInteractComponent::CurrentCircumference() const
{
	if (!bShaft || !Mesh.IsValid()) return 0.f;
	// This figure's own value, then the node of a graph it runs by itself,
	// then the generated guide, which also counts while guidance is off.
	float Base = ShaftCircumferenceOverride;
	if (Base <= 0.f && !bGuideAttached) Base = DTHInteract::OwnCalibration(Mesh.Get());
	if (Base <= 0.f) Base = GuideCircumference;
	if (Base <= 0.f) return 0.f;
	const float Scale = float(Mesh->GetSocketTransform(DTHInteract::ScaleBone, RTS_Component).GetScale3D().X);
	return Base * (Scale > 0.f ? Scale : 1.f);
}

void UDTHInteractComponent::ReportGuide(float InWeight, const FVector& InAnimatedTip)
{
	// One report a frame, the first. Graphs update before the post-process,
	// so with two guide nodes on one mesh the first one saw the animated tip
	// and the second one a tip that is already guided. Pairing on that would
	// let guidance hold a pair together by itself.
	if (bHasAnimatedTip && ReportFrame == GFrameCounter) return;
	ReportFrame = GFrameCounter;
	GuideWeight = InWeight;
	AnimatedTip = InAnimatedTip;
	bHasAnimatedTip = true;
}

void UDTHInteractComponent::UpdateGuide()
{
	if (bEnabled) AttachGuide();
	// An attachment made after the pair formed can turn the order into a cycle.
	OrderAfterPartner();
	RefreshGuideInput();
}

void UDTHInteractComponent::RefreshGuideInput()
{
	const UDTHInteractSettings* S = GetDefault<UDTHInteractSettings>();
	GuideInput.Speed = S->GuideSpeed;
	GuideInput.Tolerance = S->GuideTolerance;
	GuideInput.bHasTarget = bEnabled && bGuideShaft && IsValid(Partner) && Partner->Mesh.IsValid() && Partner->Openings.IsValidIndex(Partner->Active);
	if (GuideInput.bHasTarget)
	{
		Partner->GetOpening(GuideInput.Opening, GuideInput.Inward);
		GuideInput.TargetId = Partner->Active;
		GuideInput.bAnal = Partner->ActiveOpening == EDTHOpening::Anal;
	}
	else
	{
		GuideInput.bAnal = false;
	}
	ShaftCircumference = CurrentCircumference();
}

void UDTHInteractComponent::ReleaseMorph(FDTHOpeningState& Opening)
{
	if (!Opening.bOwnsMorph) return;
	Opening.bOwnsMorph = false;
	USkeletalMeshComponent* M = Mesh.Get();
	// Only unwind a value this component wrote last.
	if (M && FMath::IsNearlyEqual(M->GetMorphTarget(Opening.Def.Morph), Opening.WrittenMorph, 1e-3f))
	{
		M->SetMorphTarget(Opening.Def.Morph, 0.f, true);
	}
}

void UDTHInteractComponent::ReleaseMorphs()
{
	for (FDTHOpeningState& Opening : Openings) ReleaseMorph(Opening);
	OpenWeight = 0.f;
}

void UDTHInteractComponent::UpdateContact(float DeltaSeconds)
{
	USkeletalMeshComponent* M = Mesh.Get();
	if (!M) return;
	double Target = 0.0;
	bool bInContact = false;
	Depth = LateralOffset = ShaftCircumference = OpenWeight = 0.f;
	if (bEnabled && IsValid(Partner) && Partner->Mesh.IsValid() && Openings.IsValidIndex(Active))
	{
		FVector Location, Inward;
		GetOpening(Location, Inward);
		const FVector Tip = Partner->Mesh->GetSocketLocation(DTHInteract::TipBone);
		const bool bAnal = Openings[Active].Def.bAnal;
		const DTHInteract::FContactSettings C = DTHInteract::ContactSettings();
		const DTHInteract::FContact Contact = DTHInteract::EvaluateContact(DTHInteract::ToCore(Location), DTHInteract::ToCore(Inward), DTHInteract::ToCore(Tip), C);
		Depth = float(Contact.Depth);
		LateralOffset = float(Contact.Lateral);
		ShaftCircumference = Partner->CurrentCircumference();
		bInContact = Contact.bInContact;
		Target = DTHInteract::ScaleByCircumference(Contact.Open, ShaftCircumference, C, bAnal);
	}

	const double Step = double(GetDefault<UDTHInteractSettings>()->OpenSpeed) * DeltaSeconds;
	for (int32 I = 0; I < Openings.Num(); ++I)
	{
		FDTHOpeningState& Opening = Openings[I];
		const FName Morph = Opening.Def.Morph;
		// An opening the pair left closes like one out of contact.
		const bool bTouched = bInContact && I == Active;
		if (!bTouched && !Opening.bOwnsMorph) continue;

		const float Current = M->GetMorphTarget(Morph);
		if (!bTouched && !FMath::IsNearlyEqual(Current, Opening.WrittenMorph, 1e-3f))
		{
			ReleaseMorph(Opening);
			continue;
		}
		Opening.WrittenMorph = float(DTHInteract::MoveToward(Current, bTouched ? Target : 0.0, Step));
		if (!bTouched && Opening.WrittenMorph <= 0.f)
		{
			M->SetMorphTarget(Morph, 0.f, true);
			Opening.bOwnsMorph = false;
			continue;
		}
		M->SetMorphTarget(Morph, Opening.WrittenMorph, false);
		Opening.bOwnsMorph = true;
		if (I == Active || Active == INDEX_NONE) OpenWeight = FMath::Max(OpenWeight, Opening.WrittenMorph);
	}
}

bool UDTHInteractSubsystem::DoesSupportWorldType(const EWorldType::Type WorldType) const
{
	return WorldType == EWorldType::Game || WorldType == EWorldType::PIE;
}

TStatId UDTHInteractSubsystem::GetStatId() const
{
	RETURN_QUICK_DECLARE_CYCLE_STAT(UDTHInteractSubsystem, STATGROUP_Tickables);
}

void UDTHInteractSubsystem::AutoAttach()
{
	for (TObjectIterator<USkeletalMeshComponent> It; It; ++It)
	{
		USkeletalMeshComponent* M = *It;
		if (!IsValid(M) || M->GetWorld() != GetWorld() || !M->IsRegistered() || M->LeaderPoseComponent.IsValid()) continue;
		const USkeletalMesh* Asset = M->GetSkeletalMeshAsset();
		if (!DTHInteract::HasShaft(Asset) && !DTHInteract::HasOpening(Asset)) continue;
		AActor* Owner = M->GetOwner();
		if (!Owner || !Owner->HasActorBegunPlay()) continue;

		// A component placed by hand is the one Details shows. Bind every
		// hand-added component on this actor, including one added after play
		// had already started, then retire only the auto component of a mesh
		// a hand-added one now holds. Other meshes of the same actor still
		// get their own auto component.
		TInlineComponentArray<UDTHInteractComponent*> Existing(Owner);
		for (UDTHInteractComponent* C : Existing)
		{
			if (C->bAutoAttached || C->bRetired) continue;
			if (!C->IsRegistered()) C->RegisterComponent();
			else
			{
				Register(C);
				if (!C->GetFigureMesh()) C->Bind();
			}
		}
		TInlineComponentArray<UDTHInteractComponent*> Bound(Owner);
		bool bUserHolds = false;
		for (UDTHInteractComponent* C : Bound)
		{
			if (!C->bAutoAttached && !C->bRetired && C->GetFigureMesh() == M) bUserHolds = true;
		}
		if (bUserHolds)
		{
			for (UDTHInteractComponent* C : Bound)
			{
				if (C->bAutoAttached && C->GetFigureMesh() == M) C->RetireAuto();
			}
			continue;
		}
		if (UDTHInteractComponent::FindFor(M)) continue;

		UDTHInteractComponent* C = NewObject<UDTHInteractComponent>(Owner, NAME_None, RF_Transient);
		C->bAutoAttached = true;
		C->RegisterComponent();
	}
}

void UDTHInteractSubsystem::Pair()
{
	const double Limit = GetDefault<UDTHInteractSettings>()->PairDistance;
	struct FCandidate { double Gap; UDTHInteractComponent* Opening; UDTHInteractComponent* Shaft; };
	TArray<FCandidate> Candidates;
	TArray<UDTHInteractComponent*> Openings, Shafts;
	for (const TWeakObjectPtr<UDTHInteractComponent>& Weak : Components)
	{
		UDTHInteractComponent* C = Weak.Get();
		if (!C) continue;
		const bool bBound = C->Bind();
		if (!bBound || !C->bEnabled)
		{
			if (!bBound) C->WarnBindFailure();
			C->SetPartner(nullptr);
			continue;
		}
		(C->IsOpening() ? Openings : Shafts).Add(C);
	}
	for (UDTHInteractComponent* O : Openings)
	{
		for (UDTHInteractComponent* S : Shafts)
		{
			if (O->FixedPartner && O->FixedPartner != S->GetOwner()) continue;
			if (S->FixedPartner && S->FixedPartner != O->GetOwner()) continue;
			double Gap = O->PairGap(S, S->AnchorLocation());
			if (Gap < 0.0)
			{
				if (O->HasOpeningNear(S->AnchorLocation(), Limit)) O->WarnMissingOpening(S);
				continue;
			}
			// A little hysteresis keeps two close figures from trading partners.
			if (O->Partner == S) Gap -= 5.0;
			if (Gap <= Limit) Candidates.Add({Gap, O, S});
		}
	}
	Candidates.Sort([](const FCandidate& A, const FCandidate& B) { return A.Gap < B.Gap; });
	TSet<UDTHInteractComponent*> Taken;
	for (const FCandidate& C : Candidates)
	{
		if (Taken.Contains(C.Opening) || Taken.Contains(C.Shaft)) continue;
		Taken.Add(C.Opening);
		Taken.Add(C.Shaft);
		C.Opening->SetPartner(C.Shaft);
	}
	for (UDTHInteractComponent* O : Openings) if (!Taken.Contains(O)) O->SetPartner(nullptr);
	for (UDTHInteractComponent* S : Shafts) if (!Taken.Contains(S)) S->SetPartner(nullptr);
}

void UDTHInteractSubsystem::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	UWorld* World = GetWorld();
	if (!World || !World->HasBegunPlay()) return;

	ScanCountdown -= DeltaTime;
	if (ScanCountdown <= 0.f)
	{
		ScanCountdown = 1.f;
		if (GetDefault<UDTHInteractSettings>()->bAutoAttach) AutoAttach();
		Components.RemoveAll([](const TWeakObjectPtr<UDTHInteractComponent>& C) { return !C.IsValid(); });
	}
	if (Components.IsEmpty()) return;

	Pair();
	for (const TWeakObjectPtr<UDTHInteractComponent>& Weak : Components)
	{
		UDTHInteractComponent* C = Weak.Get();
		if (!C || !C->GetFigureMesh()) continue;
		if (C->IsShaft()) C->UpdateGuide();
		else
		{
			C->ChooseOpening();
			C->UpdateContact(DeltaTime);
		}
	}
}
