#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimNodeBase.h"
#include "BoneIndices.h"
#include "DTHInteract.h"
#include "AnimNode_DTHShaftGuide.generated.h"

// Bends the Dicktator shaft through the opening of the paired figure.
// Place it after any other correction of the pose. Without a DTH Interact
// component on the actor the pose passes through unchanged.
USTRUCT(BlueprintInternalUseOnly)
struct DTHINTERACT_API FAnimNode_DTHShaftGuide : public FAnimNode_Base
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = Links)
	FPoseLink Source;

	// Edited through the graph node's own Details panel, which also writes
	// the compiled copy, so a change needs no compile.
	UPROPERTY()
	FDTHShaftCalibration Calibration;

	virtual void Initialize_AnyThread(const FAnimationInitializeContext& Context) override;
	virtual void CacheBones_AnyThread(const FAnimationCacheBonesContext& Context) override;
	virtual void Update_AnyThread(const FAnimationUpdateContext& Context) override;
	virtual void Evaluate_AnyThread(FPoseContext& Output) override;
	virtual void GatherDebugData(FNodeDebugData& DebugData) override;
	virtual bool HasPreUpdate() const override { return true; }
	virtual void PreUpdate(const UAnimInstance* InAnimInstance) override;

private:
	TArray<FCompactPoseBoneIndex> Chain;
	FDTHGuideInput Input;
	float PendingTime = 0.f;
	double Weight = 0.0;
	FVector AnimatedTip = FVector::ZeroVector;
	bool bEvaluated = false;
};
