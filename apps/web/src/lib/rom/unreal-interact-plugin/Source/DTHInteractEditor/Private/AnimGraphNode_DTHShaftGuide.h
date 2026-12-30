#pragma once

#include "CoreMinimal.h"
#include "AnimGraphNode_Base.h"
#include "AnimNode_DTHShaftGuide.h"
#include "AnimGraphNode_DTHShaftGuide.generated.h"

class UAnimBlueprint;
class USkeletalMesh;

UCLASS()
class UAnimGraphNode_DTHShaftGuide : public UAnimGraphNode_Base
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, Category = Settings)
	FAnimNode_DTHShaftGuide Node;

	virtual FText GetNodeTitle(ENodeTitleType::Type TitleType) const override;
	virtual FText GetTooltipText() const override;
	virtual FText GetMenuCategory() const override;
	virtual void CustomizeDetails(IDetailLayoutBuilder& DetailBuilder) override;
	virtual void GetNodeContextMenuActions(UToolMenu* Menu, UGraphNodeContextMenuContext* Context) const override;

	// The mesh this node is calibrated on: the one a generated guide was
	// built for, else the preview mesh of the anim blueprint.
	USkeletalMesh* FindCalibrationMesh() const;

	// Writes the calibration here and into the compiled class, as one undo step.
	void SetCalibration(const FDTHShaftCalibration& Calibration, const FText& Description);

	// Measures the shaft again and keeps an override. False, with the old
	// value kept, when there is no mesh or nothing to measure.
	bool Recalibrate();
};

namespace DTHInteractEditor
{
	// The first DTH Shaft Guide node of an anim blueprint.
	UAnimGraphNode_DTHShaftGuide* FindGuideNode(const UAnimBlueprint* Blueprint);

	void RegisterCalibrationDetails();
	void UnregisterCalibrationDetails();
	void Notify(const FText& Text);
}
