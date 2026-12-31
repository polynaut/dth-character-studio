// Runtime side of DTH Character Studio Interact: pairs a Dicktator figure
// with a receiving figure, drives the morph of the vaginal or anal opening
// and hands that opening to the DTH Shaft Guide anim node.
#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimInstance.h"
#include "Components/ActorComponent.h"
#include "Engine/DeveloperSettings.h"
#include "Subsystems/WorldSubsystem.h"
#include "DTHInteract.generated.h"

class USkeletalMesh;
class USkeletalMeshComponent;
struct FReferenceSkeleton;
struct FDTHShaftCalibration;

DECLARE_LOG_CATEGORY_EXTERN(LogDTHInteract, Log, All);

namespace DTHInteract
{
	DTHINTERACT_API extern const FName TipBone;
	DTHINTERACT_API extern const TCHAR* GuideFolder;

	// The bones and the morph of one opening. The inward axis runs from Bone
	// to EndBone, or along Bone's local +Z when EndBone is none.
	struct FOpeningDef
	{
		FName Bone;
		FName EndBone;
		FName Morph;
		bool bAnal = false;
	};
	// The openings a mesh has, vaginal first.
	DTHINTERACT_API TArray<FOpeningDef> FindOpenings(const USkeletalMesh* Mesh);
	// A receiving figure: a vaginal opening, or an anal opening on a mesh
	// without a shaft. A Dicktator figure receives only with Dicktator Receives.
	DTHINTERACT_API bool HasOpening(const USkeletalMesh* Mesh);
	DTHINTERACT_API bool HasShaft(const USkeletalMesh* Mesh);

	// Mesh bone indices of dk9_shaft_01..10 followed by dk9_glans_tip. Empty
	// when the skeleton does not have that chain. dk9_penis_root is left out
	// because the scrotum hangs off it, and the bones between the last shaft
	// bone and the tip zigzag, so they move as one rigid piece.
	DTHINTERACT_API TArray<int32> ShaftChain(const FReferenceSkeleton& Skeleton);

	// Package path of the guide anim blueprint generated for a mesh. The second
	// form takes the asset name and object path ("/Game/A/Mesh.Mesh"), for a
	// mesh that is only known from the asset registry.
	DTHINTERACT_API FString GuidePackageName(const USkeletalMesh* Mesh);
	DTHINTERACT_API FString GuidePackageName(const FString& MeshName, const FString& MeshPath);

	// The calibration of the first DTH Shaft Guide node in an anim instance
	// that holds a value. Empty when there is none.
	DTHINTERACT_API FDTHShaftCalibration FindCalibration(const UAnimInstance* Instance);
}

// Which opening of the receiving figure a pair uses.
UENUM(BlueprintType)
enum class EDTHTargetOpening : uint8
{
	// The other figure's choice, else the project setting.
	ProjectDefault UMETA(DisplayName = "Project Default"),
	Vaginal,
	Anal,
};

UENUM(BlueprintType)
enum class EDTHOpening : uint8
{
	None,
	Vaginal,
	Anal,
};

UCLASS(config = Game, defaultconfig, meta = (DisplayName = "DTH Character Studio Interact"))
class DTHINTERACT_API UDTHInteractSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	virtual FName GetCategoryName() const override { return TEXT("Plugins"); }

	// Add a DTH Interact component to every Golden Palace and Dicktator figure
	// when play starts. Off: only figures you gave the component take part.
	UPROPERTY(config, EditAnywhere, Category = "Setup")
	bool bAutoAttach = true;

	// Build the guide anim blueprint and measure the shaft circumference for
	// Dicktator figures found in the open level.
	UPROPERTY(config, EditAnywhere, Category = "Setup")
	bool bAutoPrepare = true;

	// Which opening a pair uses unless a DTH Interact component of either
	// figure says otherwise. Vaginal unless you set it. An anal animation
	// needs Anal here or on one of the two figures.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (InvalidEnumValues = "ProjectDefault"))
	EDTHTargetOpening DefaultTargetOpening = EDTHTargetOpening::Vaginal;

	// Tip farther than this from the opening is not a pair.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "1", Units = "cm"))
	float PairDistance = 40.f;

	// Outside the opening, its morph rises across this distance.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0", Units = "cm"))
	float ApproachDistance = 8.f;

	// Shaft circumference at which full contact opens genVaginaOpen to 1.
	// A thinner shaft opens it proportionally less.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0.1", Units = "cm"))
	float FullOpenCircumference = 19.24f;

	// Shaft circumference at which full contact opens genAnusOpen or
	// dk9AnusOpen to 1. A thinner shaft opens it proportionally less.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0.1", Units = "cm"))
	float AnalFullOpenCircumference = 19.24f;

	// How fast the opening morph moves, in weight per second.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0.1"))
	float OpenSpeed = 10.f;

	// How fast shaft guidance fades in and out, in weight per second.
	UPROPERTY(config, EditAnywhere, Category = "Guidance", meta = (ClampMin = "0.1"))
	float GuideSpeed = 4.f;

	// How far the animated shaft may pass beside the opening at full guidance.
	UPROPERTY(config, EditAnywhere, Category = "Guidance", meta = (ClampMin = "0", Units = "cm"))
	float GuideTolerance = 10.f;
};

// How thick the shaft is. Held by the DTH Shaft Guide node and edited in its
// Details panel.
USTRUCT(BlueprintType)
struct DTHINTERACT_API FDTHShaftCalibration
{
	GENERATED_BODY()

	// Measured on the mesh in its reference pose. 0 when unknown.
	UPROPERTY(BlueprintReadOnly, Category = "DTH Interact")
	float MeasuredCircumference = 0.f;

	UPROPERTY(BlueprintReadOnly, Category = "DTH Interact")
	bool bUseOverride = false;

	// Kept while the override is off and when the shaft is measured again.
	UPROPERTY(BlueprintReadOnly, Category = "DTH Interact")
	float OverrideCircumference = 0.f;

	bool IsOverridden() const { return bUseOverride && OverrideCircumference > 0.f; }
	float Effective() const { return IsOverridden() ? OverrideCircumference : MeasuredCircumference; }
};

// Parent class of the generated post-process anim blueprint.
UCLASS(Blueprintable)
class DTHINTERACT_API UDTHShaftGuideAnimInstance : public UAnimInstance
{
	GENERATED_BODY()

public:
	// What guides built before plugin version 10 stored. Only read until
	// such a guide is built again.
	UPROPERTY()
	float ShaftDiameter = 0.f;

	// The post-process anim blueprint of the mesh, which runs before the guide.
	UPROPERTY(VisibleDefaultsOnly, BlueprintReadOnly, Category = "DTH Interact")
	TSubclassOf<UAnimInstance> InnerPostProcess;

	UPROPERTY()
	int32 BuildVersion = 0;
};

// What the anim node reads on the game thread before it evaluates.
struct FDTHGuideInput
{
	bool bHasTarget = false;
	// Changes when the target moves to another opening of the same figure.
	int32 TargetId = 0;
	FVector Opening = FVector::ZeroVector;
	FVector Inward = FVector::UpVector;
	float Speed = 4.f;
	float Tolerance = 10.f;
	// Anal guidance lets the canal cross the approach. Vaginal keeps the
	// facing and outside checks.
	bool bAnal = false;
};

struct FDTHOpeningState
{
	DTHInteract::FOpeningDef Def;
	bool bOwnsMorph = false;
	float WrittenMorph = 0.f;
};

UCLASS(ClassGroup = (DTH), meta = (BlueprintSpawnableComponent, DisplayName = "DTH Interact"))
class DTHINTERACT_API UDTHInteractComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UDTHInteractComponent();

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact")
	bool bEnabled = true;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact")
	bool bGuideShaft = true;

	// Which opening this figure's pair uses. Project Default follows the
	// project setting, which is Vaginal. Set Anal on either figure of an
	// anal animation; when both name one, the receiving figure wins.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact")
	EDTHTargetOpening TargetOpening = EDTHTargetOpening::ProjectDefault;

	// This Dicktator figure takes the receiving part, with its anal opening.
	// Has no effect on a Golden Palace figure.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact", meta = (DisplayName = "Dicktator Receives"))
	bool bDicktatorReceives = false;

	// Only pair with this actor. Empty: the nearest figure.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact")
	TObjectPtr<AActor> FixedPartner;

	// For this figure only: overrides the circumference of its shaft guide
	// when above zero.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact", meta = (ClampMin = "0", Units = "cm"))
	float ShaftCircumferenceOverride = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	TObjectPtr<UDTHInteractComponent> Partner;

	// The opening the pair uses.
	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	EDTHOpening ActiveOpening = EDTHOpening::None;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float OpenWeight = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float Depth = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float LateralOffset = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float GuideWeight = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float ShaftCircumference = 0.f;

	UFUNCTION(BlueprintPure, Category = "DTH Interact")
	USkeletalMeshComponent* GetFigureMesh() const { return Mesh.Get(); }

	static UDTHInteractComponent* FindFor(const USkeletalMeshComponent* InMesh);

	bool IsOpening() const { return bOpening; }
	bool IsShaft() const { return bShaft; }
	void WarnBindFailure();
	void WarnMissingOpening(const UDTHInteractComponent* Shaft);
	// Set on the component Auto Attach creates. A component added by hand
	// takes the mesh from it, so the Details panel edits the one that runs.
	bool bAutoAttached = false;
	bool bRetired = false;
	bool Bind();
	void RetireAuto();
	void AttachGuide();
	void DetachGuide();
	void SetPartner(UDTHInteractComponent* InPartner);
	// Shaft only: tick after the partner's mesh, unless that closes a cycle.
	void OrderAfterPartner();
	FVector AnchorLocation() const;
	// Receiving side: distance from Tip to the nearest opening this pair may
	// use. Negative when there is none.
	double PairGap(const UDTHInteractComponent* Shaft, const FVector& Tip) const;
	// Tip is within Limit of an opening this mesh has, including one the
	// current Target Opening does not use.
	bool HasOpeningNear(const FVector& Tip, double Limit) const;
	void ChooseOpening();
	void GetOpening(FVector& OutLocation, FVector& OutInward) const;
	void UpdateContact(float DeltaSeconds);
	// From the subsystem tick only: it may swap the post-process anim instance.
	void UpdateGuide();
	// What the guide node reads. Safe while an anim instance updates.
	void RefreshGuideInput();
	float CurrentCircumference() const;

	const FDTHGuideInput& GetGuideInput() const { return GuideInput; }
	void ReportGuide(float InWeight, const FVector& InAnimatedTip);

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	void ReleaseMorph(FDTHOpeningState& Opening);
	void ReleaseMorphs();
	EDTHTargetOpening WantedOpening(const UDTHInteractComponent* Shaft) const;
	bool Allows(int32 Index, EDTHTargetOpening Wanted) const;
	void GetOpeningAt(int32 Index, FVector& OutLocation, FVector& OutInward) const;

	TWeakObjectPtr<USkeletalMeshComponent> Mesh;
	TWeakObjectPtr<USkeletalMesh> BoundAsset;
	UPROPERTY(Transient)
	TSubclassOf<UAnimInstance> GuideClass;
	bool bOpening = false;
	bool bShaft = false;
	bool bBoundReceives = false;
	TArray<FDTHOpeningState> Openings;
	int32 Active = INDEX_NONE;
	bool bGuideAttached = false;
	bool bGuideTried = false;
	bool bHasAnimatedTip = false;
	// This shaft made its mesh tick after the partner's, and takes that back.
	bool bOrdered = false;
	bool bWarnedBind = false;
	bool bWarnedOpening = false;
	uint64 ReportFrame = 0;
	float GuideCircumference = 0.f;
	FVector AnimatedTip = FVector::ZeroVector;
	FDTHGuideInput GuideInput;
};

UCLASS()
class DTHINTERACT_API UDTHInteractSubsystem : public UTickableWorldSubsystem
{
	GENERATED_BODY()

public:
	virtual void Tick(float DeltaTime) override;
	virtual TStatId GetStatId() const override;

	void Register(UDTHInteractComponent* Component) { Components.AddUnique(Component); }
	void Unregister(UDTHInteractComponent* Component) { Components.Remove(Component); }

protected:
	virtual bool DoesSupportWorldType(const EWorldType::Type WorldType) const override;

private:
	void AutoAttach();
	void Pair();

	TArray<TWeakObjectPtr<UDTHInteractComponent>> Components;
	float ScanCountdown = 0.f;
};
