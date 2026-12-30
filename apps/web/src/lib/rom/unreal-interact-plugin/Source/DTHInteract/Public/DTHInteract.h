// Runtime side of DTH Character Studio Interact: pairs a Golden Palace figure
// with a Dicktator figure, drives genVaginaOpen and hands the opening to the
// DTH Shaft Guide anim node.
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

DECLARE_LOG_CATEGORY_EXTERN(LogDTHInteract, Log, All);

namespace DTHInteract
{
	DTHINTERACT_API extern const FName OpeningBone;
	DTHINTERACT_API extern const FName TipBone;
	DTHINTERACT_API extern const FName OpenMorph;
	DTHINTERACT_API extern const TCHAR* GuideFolder;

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
}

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

	// Build the guide anim blueprint and measure the shaft diameter for
	// Dicktator figures found in the open level.
	UPROPERTY(config, EditAnywhere, Category = "Setup")
	bool bAutoPrepare = true;

	// Tip farther than this from the opening is not a pair.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "1", Units = "cm"))
	float PairDistance = 40.f;

	// Outside the opening, genVaginaOpen rises across this distance.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0", Units = "cm"))
	float ApproachDistance = 8.f;

	// Shaft diameter at which full contact opens genVaginaOpen to 1.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0.1", Units = "cm"))
	float FullOpenDiameter = 6.133f;

	// How fast genVaginaOpen moves, in weight per second.
	UPROPERTY(config, EditAnywhere, Category = "Contact", meta = (ClampMin = "0.1"))
	float OpenSpeed = 10.f;

	// How fast shaft guidance fades in and out, in weight per second.
	UPROPERTY(config, EditAnywhere, Category = "Guidance", meta = (ClampMin = "0.1"))
	float GuideSpeed = 4.f;

	// How far the animated shaft may pass beside the opening at full guidance.
	UPROPERTY(config, EditAnywhere, Category = "Guidance", meta = (ClampMin = "0", Units = "cm"))
	float GuideTolerance = 10.f;
};

// Parent class of the generated post-process anim blueprint. Its class
// defaults carry what was measured once in the editor.
UCLASS(Blueprintable)
class DTHINTERACT_API UDTHShaftGuideAnimInstance : public UAnimInstance
{
	GENERATED_BODY()

public:
	// Median shaft diameter of the mesh in its reference pose.
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "DTH Interact", meta = (Units = "cm"))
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
	FVector Opening = FVector::ZeroVector;
	FVector Inward = FVector::UpVector;
	float Speed = 4.f;
	float Tolerance = 10.f;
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

	// Only pair with this actor. Empty: the nearest figure.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact")
	TObjectPtr<AActor> FixedPartner;

	// Overrides the diameter measured in the editor when above zero.
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "DTH Interact", meta = (ClampMin = "0", Units = "cm"))
	float ShaftDiameterOverride = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	TObjectPtr<UDTHInteractComponent> Partner;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float OpenWeight = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float Depth = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float LateralOffset = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float GuideWeight = 0.f;

	UPROPERTY(Transient, VisibleInstanceOnly, BlueprintReadOnly, Category = "DTH Interact|State")
	float ShaftDiameter = 0.f;

	UFUNCTION(BlueprintPure, Category = "DTH Interact")
	USkeletalMeshComponent* GetFigureMesh() const { return Mesh.Get(); }

	static UDTHInteractComponent* FindFor(const USkeletalMeshComponent* InMesh);

	bool IsOpening() const { return bOpening; }
	bool IsShaft() const { return bShaft; }
	bool Bind();
	void AttachGuide();
	void DetachGuide();
	void SetPartner(UDTHInteractComponent* InPartner);
	// Shaft only: tick after the partner's mesh, unless that closes a cycle.
	void OrderAfterPartner();
	FVector AnchorLocation() const;
	void GetOpening(FVector& OutLocation, FVector& OutInward) const;
	void UpdateContact(float DeltaSeconds);
	// From the subsystem tick only: it may swap the post-process anim instance.
	void UpdateGuide();
	// What the guide node reads. Safe while an anim instance updates.
	void RefreshGuideInput();
	float CurrentDiameter() const;

	const FDTHGuideInput& GetGuideInput() const { return GuideInput; }
	void ReportGuide(float InWeight, const FVector& InAnimatedTip);

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	void ReleaseMorph();

	TWeakObjectPtr<USkeletalMeshComponent> Mesh;
	TWeakObjectPtr<USkeletalMesh> BoundAsset;
	UPROPERTY(Transient)
	TSubclassOf<UAnimInstance> GuideClass;
	bool bOpening = false;
	bool bShaft = false;
	bool bOwnsMorph = false;
	bool bGuideAttached = false;
	bool bGuideTried = false;
	bool bHasAnimatedTip = false;
	// This shaft made its mesh tick after the partner's, and takes that back.
	bool bOrdered = false;
	uint64 ReportFrame = 0;
	float WrittenMorph = 0.f;
	float MeasuredDiameter = 0.f;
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
