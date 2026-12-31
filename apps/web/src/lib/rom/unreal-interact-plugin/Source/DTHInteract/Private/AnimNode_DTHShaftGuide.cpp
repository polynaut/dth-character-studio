#include "AnimNode_DTHShaftGuide.h"

#include "Animation/AnimInstanceProxy.h"
#include "BonePose.h"
#include "Components/SkeletalMeshComponent.h"
#include "DTHInteractCore.h"
#include "Engine/SkeletalMesh.h"

namespace
{
	DTHInteract::FVec GuideVec(const FVector& V) { return DTHInteract::FVec(V.X, V.Y, V.Z); }
	FVector EngineVec(const DTHInteract::FVec& V) { return FVector(V.X, V.Y, V.Z); }
}

void FAnimNode_DTHShaftGuide::Initialize_AnyThread(const FAnimationInitializeContext& Context)
{
	FAnimNode_Base::Initialize_AnyThread(Context);
	Source.Initialize(Context);
	Weight = 0.0;
	PendingTime = 0.f;
	bEvaluated = false;
}

void FAnimNode_DTHShaftGuide::CacheBones_AnyThread(const FAnimationCacheBonesContext& Context)
{
	Source.CacheBones(Context);
	Chain.Reset();
	const FBoneContainer& Bones = Context.AnimInstanceProxy->GetRequiredBones();
	const USkeletalMesh* Mesh = Bones.GetSkeletalMeshAsset();
	if (!Mesh) return;
	for (const int32 Bone : DTHInteract::ShaftChain(Mesh->GetRefSkeleton()))
	{
		const FCompactPoseBoneIndex Index = Bones.MakeCompactPoseIndex(FMeshPoseBoneIndex(Bone));
		if (Index.GetInt() == INDEX_NONE)
		{
			Chain.Reset();
			return;
		}
		Chain.Add(Index);
	}
}

void FAnimNode_DTHShaftGuide::PreUpdate(const UAnimInstance* InAnimInstance)
{
	UDTHInteractComponent* Component = UDTHInteractComponent::FindFor(InAnimInstance->GetSkelMeshComponent());
	if (!Component)
	{
		Input.bHasTarget = false;
		return;
	}
	if (bEvaluated) Component->ReportGuide(float(Weight), AnimatedTip);
	// Not UpdateGuide: that may swap the post-process anim instance, and this
	// runs while an anim instance of the same mesh updates.
	Component->RefreshGuideInput();
	const FDTHGuideInput& Next = Component->GetGuideInput();
	// Keep the last target while fading out, also on the way to another
	// opening, so the shaft does not jump across.
	Input.bHasTarget = Next.bHasTarget && (Weight <= 1e-4 || Next.TargetId == Input.TargetId);
	Input.Speed = Next.Speed;
	Input.Tolerance = Next.Tolerance;
	if (Input.bHasTarget)
	{
		Input.TargetId = Next.TargetId;
		Input.Opening = Next.Opening;
		Input.Inward = Next.Inward;
		Input.bAnal = Next.bAnal;
	}
}

void FAnimNode_DTHShaftGuide::Update_AnyThread(const FAnimationUpdateContext& Context)
{
	Source.Update(Context);
	PendingTime += Context.GetDeltaTime();
}

void FAnimNode_DTHShaftGuide::Evaluate_AnyThread(FPoseContext& Output)
{
	Source.Evaluate(Output);
	if (Chain.Num() < 2) return;

	FCSPose<FCompactPose> Pose;
	Pose.InitPose(Output.Pose);

	// Solve in world space so the tolerances stay in centimetres on scaled figures.
	const FTransform ToWorld = Output.AnimInstanceProxy->GetComponentTransform();
	std::vector<DTHInteract::FVec> Animated;
	Animated.reserve(Chain.Num());
	for (const FCompactPoseBoneIndex Index : Chain)
	{
		Animated.push_back(GuideVec(ToWorld.TransformPosition(Pose.GetComponentSpaceTransform(Index).GetLocation())));
	}
	AnimatedTip = Pose.GetComponentSpaceTransform(Chain.Last()).GetLocation();
	bEvaluated = true;

	DTHInteract::FGuideSettings Settings;
	Settings.MissLimit = Input.Tolerance + (Settings.MissLimit - Settings.MissFull);
	Settings.MissFull = Input.Tolerance;
	const DTHInteract::FVec Opening = GuideVec(Input.Opening);
	const DTHInteract::FVec Inward = GuideVec(Input.Inward);
	const double Target = Input.bHasTarget ? DTHInteract::GuideWeight(Animated, Opening, Inward, Settings, Input.bAnal) : 0.0;
	Weight = DTHInteract::MoveToward(Weight, Target, double(Input.Speed) * PendingTime);
	PendingTime = 0.f;
	if (Weight <= 1e-4) return;

	const std::vector<DTHInteract::FVec> Solved = DTHInteract::SolveChain(Animated, Opening, Inward, Weight, Settings);

	// Only joint rotations change, so everything below a joint, the glans and
	// the foreskin included, follows rigidly.
	const FBoneContainer& Bones = Output.Pose.GetBoneContainer();
	const FQuat WorldToComponent = ToWorld.GetRotation().Inverse();
	FQuat Carried = FQuat::Identity;
	for (int32 I = 0; I + 1 < Chain.Num(); ++I)
	{
		const FVector From = (WorldToComponent * EngineVec(Animated[I + 1] - Animated[I])).GetSafeNormal();
		const FVector To = (WorldToComponent * EngineVec(Solved[I + 1] - Solved[I])).GetSafeNormal();
		if (From.IsZero() || To.IsZero()) continue;
		// Step on from the rotation already carried, which keeps twist out.
		const FQuat Next = (FQuat::FindBetweenNormals(Carried.RotateVector(From), To) * Carried).GetNormalized();

		const FQuat Joint = Pose.GetComponentSpaceTransform(Chain[I]).GetRotation();
		const FCompactPoseBoneIndex ParentIndex = Bones.GetParentBoneIndex(Chain[I]);
		const FQuat Parent = ParentIndex.GetInt() == INDEX_NONE ? FQuat::Identity : Pose.GetComponentSpaceTransform(ParentIndex).GetRotation();
		Output.Pose[Chain[I]].SetRotation(((Carried * Parent).Inverse() * (Next * Joint)).GetNormalized());
		Carried = Next;
	}
}

void FAnimNode_DTHShaftGuide::GatherDebugData(FNodeDebugData& DebugData)
{
	DebugData.AddDebugItem(FString::Printf(TEXT("DTH Shaft Guide (weight %.2f)"), Weight));
	Source.GatherDebugData(DebugData);
}
