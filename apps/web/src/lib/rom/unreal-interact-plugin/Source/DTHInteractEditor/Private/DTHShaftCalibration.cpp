#include "AnimGraphNode_DTHShaftGuide.h"
#include "DTHInteractEditorLibrary.h"

#include "Animation/AnimBlueprint.h"
#include "Animation/AnimBlueprintGeneratedClass.h"
#include "Animation/Skeleton.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "DetailCategoryBuilder.h"
#include "DetailLayoutBuilder.h"
#include "DetailWidgetRow.h"
#include "DTHInteractCore.h"
#include "Editor.h"
#include "Engine/SkeletalMesh.h"
#include "IDetailCustomization.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Modules/ModuleManager.h"
#include "PropertyEditorModule.h"
#include "ScopedTransaction.h"
#include "ToolMenus.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SCheckBox.h"
#include "Widgets/Input/SNumericEntryBox.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Text/STextBlock.h"

#define LOCTEXT_NAMESPACE "DTHShaftCalibration"

namespace
{
	FText Centimetres(float Value)
	{
		FNumberFormattingOptions Options;
		Options.SetMinimumFractionalDigits(2).SetMaximumFractionalDigits(2);
		return FText::Format(LOCTEXT("Centimetres", "{0} cm"), FText::AsNumber(Value, &Options));
	}

	bool CanEditCalibration()
	{
		return !GEditor || !GEditor->PlayWorld;
	}

	bool IsGeneratedGuide(const UAnimBlueprint* Blueprint)
	{
		return Blueprint && Blueprint->ParentClass && Blueprint->ParentClass->IsChildOf(UDTHShaftGuideAnimInstance::StaticClass());
	}

	// A guide built before plugin version 10 only has a diameter.
	FDTHShaftCalibration ReadCalibration(const UAnimGraphNode_DTHShaftGuide* Node)
	{
		FDTHShaftCalibration Calibration = Node->Node.Calibration;
		if (Calibration.MeasuredCircumference <= 0.f && Node->HasValidBlueprint())
		{
			const UAnimBlueprint* Blueprint = Node->GetAnimBlueprint();
			if (IsGeneratedGuide(Blueprint) && Blueprint->GeneratedClass)
			{
				const UDTHShaftGuideAnimInstance* Defaults = Cast<UDTHShaftGuideAnimInstance>(Blueprint->GeneratedClass->GetDefaultObject());
				if (Defaults) Calibration.MeasuredCircumference = Defaults->ShaftDiameter * UE_PI;
			}
		}
		return Calibration;
	}

	TSharedRef<SWidget> Label(const FText& Text, const FText& Tooltip)
	{
		return SNew(STextBlock).Text(Text).ToolTipText(Tooltip).Font(IDetailLayoutBuilder::GetDetailFont());
	}

	void AddCalibrationRows(IDetailLayoutBuilder& DetailBuilder, UAnimGraphNode_DTHShaftGuide* GuideNode)
	{
		const TWeakObjectPtr<UAnimGraphNode_DTHShaftGuide> Weak(GuideNode);
		const auto Read = [Weak]() { return Weak.IsValid() ? ReadCalibration(Weak.Get()) : FDTHShaftCalibration(); };
		const TAttribute<bool> Editable = TAttribute<bool>::CreateLambda([Weak]() { return Weak.IsValid() && CanEditCalibration(); });

		IDetailCategoryBuilder& Category = DetailBuilder.EditCategory("DTHShaftCalibration", LOCTEXT("Category", "Shaft Calibration"), ECategoryPriority::Important);

		const FText MeasuredLabel = LOCTEXT("Measured", "Measured Circumference");
		const FText MeasuredTip = LOCTEXT("MeasuredTip", "Circumference of the shaft, measured on the skeletal mesh in its reference pose. Morph targets are not included.");
		Category.AddCustomRow(MeasuredLabel)
		.NameContent()[Label(MeasuredLabel, MeasuredTip)]
		.ValueContent().MinDesiredWidth(240.f)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1.f).VAlign(VAlign_Center)
			[
				SNew(STextBlock)
				.Font(IDetailLayoutBuilder::GetDetailFont())
				.ToolTipText(MeasuredTip)
				.Text_Lambda([Read]()
				{
					const float Value = Read().MeasuredCircumference;
					return Value > 0.f ? Centimetres(Value) : LOCTEXT("NotMeasured", "Not measured");
				})
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8.f, 0.f, 0.f, 0.f)
			[
				SNew(SButton)
				.Text(LOCTEXT("Recalibrate", "Recalibrate"))
				.ToolTipText(LOCTEXT("RecalibrateTip", "Measures the shaft on the skeletal mesh again, for example after a reimport. An override is kept."))
				.IsEnabled(Editable)
				.OnClicked_Lambda([Weak]()
				{
					if (Weak.IsValid()) Weak->Recalibrate();
					return FReply::Handled();
				})
			]
		];

		const FText OverrideLabel = LOCTEXT("Override", "Override Circumference");
		const FText OverrideTip = LOCTEXT("OverrideTip", "Use this circumference instead of the measured one. Recalibrating keeps it. Untick to go back to the measured value.");
		Category.AddCustomRow(OverrideLabel)
		.NameContent()[Label(OverrideLabel, OverrideTip)]
		.ValueContent().MinDesiredWidth(240.f)
		[
			SNew(SHorizontalBox).IsEnabled(Editable).ToolTipText(OverrideTip)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0.f, 0.f, 6.f, 0.f)
			[
				SNew(SCheckBox)
				.IsChecked_Lambda([Read]() { return Read().IsOverridden() ? ECheckBoxState::Checked : ECheckBoxState::Unchecked; })
				.OnCheckStateChanged_Lambda([Weak, Read](ECheckBoxState State)
				{
					if (!Weak.IsValid()) return;
					FDTHShaftCalibration Next = Read();
					Next.bUseOverride = State == ECheckBoxState::Checked;
					if (Next.bUseOverride && Next.OverrideCircumference <= 0.f)
					{
						Next.OverrideCircumference = Next.MeasuredCircumference > 0.f ? Next.MeasuredCircumference : GetDefault<UDTHInteractSettings>()->FullOpenCircumference;
					}
					Weak->SetCalibration(Next, LOCTEXT("ToggleOverride", "Toggle Shaft Circumference Override"));
				})
			]
			+ SHorizontalBox::Slot().FillWidth(1.f).VAlign(VAlign_Center)
			[
				SNew(SNumericEntryBox<float>)
				.Font(IDetailLayoutBuilder::GetDetailFont())
				.AllowSpin(false)
				.MinValue(0.1f)
				.MaxFractionalDigits(2)
				.IsEnabled_Lambda([Read]() { return Read().IsOverridden(); })
				.Value_Lambda([Read]() -> TOptional<float>
				{
					const float Value = Read().Effective();
					return Value > 0.f ? TOptional<float>(Value) : TOptional<float>();
				})
				.OnValueCommitted_Lambda([Weak, Read](float Value, ETextCommit::Type)
				{
					FDTHShaftCalibration Next = Read();
					if (!Weak.IsValid() || !Next.IsOverridden() || Value <= 0.f || FMath::IsNearlyEqual(Value, Next.OverrideCircumference, 0.005f)) return;
					Next.OverrideCircumference = Value;
					Weak->SetCalibration(Next, LOCTEXT("SetOverride", "Set Shaft Circumference Override"));
				})
				.Label()
				[
					SNew(STextBlock).Text(LOCTEXT("Unit", "cm")).Font(IDetailLayoutBuilder::GetDetailFont())
				]
			]
		];

		const FText ResultLabel = LOCTEXT("Result", "Resulting Opening");
		const FText ResultTip = LOCTEXT("ResultTip", "How far this circumference opens genVaginaOpen at full contact. Full Open Circumference under Project Settings > Plugins > DTH Character Studio Interact sets where it reaches 1.");
		Category.AddCustomRow(ResultLabel)
		.NameContent()[Label(ResultLabel, ResultTip)]
		.ValueContent().MinDesiredWidth(240.f)
		[
			SNew(STextBlock)
			.Font(IDetailLayoutBuilder::GetDetailFont())
			.ToolTipText(ResultTip)
			.Text_Lambda([Read]()
			{
				DTHInteract::FContactSettings Settings;
				Settings.FullOpenCircumference = GetDefault<UDTHInteractSettings>()->FullOpenCircumference;
				FNumberFormattingOptions Options;
				Options.SetMinimumFractionalDigits(2).SetMaximumFractionalDigits(2);
				return FText::Format(LOCTEXT("ResultValue", "genVaginaOpen {0}"), FText::AsNumber(DTHInteract::ScaleByCircumference(1.0, Read().Effective(), Settings), &Options));
			})
		];

		const FText AnalLabel = LOCTEXT("AnalResult", "Resulting Anal Opening");
		const FText AnalTip = LOCTEXT("AnalResultTip", "How far this circumference opens genAnusOpen or dk9AnusOpen at full contact. Anal Full Open Circumference under Project Settings > Plugins > DTH Character Studio Interact sets where it reaches 1.");
		Category.AddCustomRow(AnalLabel)
		.NameContent()[Label(AnalLabel, AnalTip)]
		.ValueContent().MinDesiredWidth(240.f)
		[
			SNew(STextBlock)
			.Font(IDetailLayoutBuilder::GetDetailFont())
			.ToolTipText(AnalTip)
			.Text_Lambda([Read]()
			{
				DTHInteract::FContactSettings Settings;
				Settings.AnalFullOpenCircumference = GetDefault<UDTHInteractSettings>()->AnalFullOpenCircumference;
				FNumberFormattingOptions Options;
				Options.SetMinimumFractionalDigits(2).SetMaximumFractionalDigits(2);
				return FText::Format(LOCTEXT("AnalResultValue", "AnusOpen {0}"), FText::AsNumber(DTHInteract::ScaleByCircumference(1.0, Read().Effective(), Settings, true), &Options));
			})
		];
	}

	// The same rows in the Class Defaults of a generated guide.
	class FDTHGuideDefaultsDetails : public IDetailCustomization
	{
	public:
		virtual void CustomizeDetails(IDetailLayoutBuilder& DetailBuilder) override
		{
			TArray<TWeakObjectPtr<UObject>> Objects;
			DetailBuilder.GetObjectsBeingCustomized(Objects);
			const UObject* Object = Objects.Num() == 1 ? Objects[0].Get() : nullptr;
			if (!Object || !Object->HasAnyFlags(RF_ClassDefaultObject)) return;
			if (UAnimGraphNode_DTHShaftGuide* Node = DTHInteractEditor::FindGuideNode(Cast<UAnimBlueprint>(Object->GetClass()->ClassGeneratedBy)))
			{
				AddCalibrationRows(DetailBuilder, Node);
			}
		}
	};
}

UAnimGraphNode_DTHShaftGuide* DTHInteractEditor::FindGuideNode(const UAnimBlueprint* Blueprint)
{
	if (!Blueprint) return nullptr;
	TArray<UAnimGraphNode_DTHShaftGuide*> Nodes;
	FBlueprintEditorUtils::GetAllNodesOfClass(Blueprint, Nodes);
	return Nodes.IsEmpty() ? nullptr : Nodes[0];
}

void DTHInteractEditor::RegisterCalibrationDetails()
{
	FPropertyEditorModule& Module = FModuleManager::LoadModuleChecked<FPropertyEditorModule>("PropertyEditor");
	Module.RegisterCustomClassLayout(UDTHShaftGuideAnimInstance::StaticClass()->GetFName(),
		FOnGetDetailCustomizationInstance::CreateLambda([]() -> TSharedRef<IDetailCustomization> { return MakeShared<FDTHGuideDefaultsDetails>(); }));
}

void DTHInteractEditor::UnregisterCalibrationDetails()
{
	if (!UObjectInitialized()) return;
	if (FPropertyEditorModule* Module = FModuleManager::GetModulePtr<FPropertyEditorModule>("PropertyEditor"))
	{
		Module->UnregisterCustomClassLayout(UDTHShaftGuideAnimInstance::StaticClass()->GetFName());
	}
}

void UAnimGraphNode_DTHShaftGuide::CustomizeDetails(IDetailLayoutBuilder& DetailBuilder)
{
	Super::CustomizeDetails(DetailBuilder);
	if (HasValidBlueprint()) AddCalibrationRows(DetailBuilder, this);
}

void UAnimGraphNode_DTHShaftGuide::GetNodeContextMenuActions(UToolMenu* Menu, UGraphNodeContextMenuContext* Context) const
{
	if (Context->bIsDebugging || Context->Pin) return;
	const TWeakObjectPtr<UAnimGraphNode_DTHShaftGuide> Weak(const_cast<UAnimGraphNode_DTHShaftGuide*>(this));
	FToolMenuSection& Section = Menu->AddSection("DTHShaftCalibration", LOCTEXT("Category", "Shaft Calibration"));
	Section.AddMenuEntry("DTHRecalibrate",
		LOCTEXT("RecalibrateMenu", "Recalibrate Shaft"),
		LOCTEXT("RecalibrateTip", "Measures the shaft on the skeletal mesh again, for example after a reimport. An override is kept."),
		FSlateIcon(),
		FUIAction(
			FExecuteAction::CreateLambda([Weak]() { if (Weak.IsValid()) Weak->Recalibrate(); }),
			FCanExecuteAction::CreateStatic(&CanEditCalibration)));
}

USkeletalMesh* UAnimGraphNode_DTHShaftGuide::FindCalibrationMesh() const
{
	if (!HasValidBlueprint()) return nullptr;
	UAnimBlueprint* Blueprint = GetAnimBlueprint();
	if (IsGeneratedGuide(Blueprint))
	{
		// Found the way the runtime finds the guide. The preview mesh of the
		// skeleton may be another figure, so it is no substitute here.
		const FString Package = Blueprint->GetOutermost()->GetName();
		TArray<FAssetData> Meshes;
		FModuleManager::LoadModuleChecked<FAssetRegistryModule>("AssetRegistry").Get().GetAssetsByClass(USkeletalMesh::StaticClass()->GetClassPathName(), Meshes, true);
		for (const FAssetData& Mesh : Meshes)
		{
			if (DTHInteract::GuidePackageName(Mesh.AssetName.ToString(), Mesh.GetObjectPathString()) == Package) return Cast<USkeletalMesh>(Mesh.GetAsset());
		}
		return nullptr;
	}
	if (USkeletalMesh* Mesh = Blueprint->GetPreviewMesh()) return Mesh;
	return Blueprint->TargetSkeleton ? Blueprint->TargetSkeleton->GetPreviewMesh(true) : nullptr;
}

void UAnimGraphNode_DTHShaftGuide::SetCalibration(const FDTHShaftCalibration& Calibration, const FText& Description)
{
	if (!HasValidBlueprint()) return;
	UAnimBlueprint* Blueprint = GetAnimBlueprint();
	UAnimBlueprintGeneratedClass* Class = Blueprint->GetAnimBlueprintGeneratedClass();
	UObject* Defaults = Class ? Class->GetDefaultObject() : nullptr;
	FAnimNode_DTHShaftGuide* Compiled = Defaults ? Class->GetPropertyInstance<FAnimNode_DTHShaftGuide>(Defaults, this) : nullptr;

	const FScopedTransaction Transaction(Description);
	Modify();
	Node.Calibration = Calibration;
	if (Compiled)
	{
		// The game reads the compiled copy. Writing it too saves a compile.
		Defaults->SetFlags(RF_Transactional);
		Defaults->Modify();
		Compiled->Calibration = Calibration;
	}
	else
	{
		FBlueprintEditorUtils::MarkBlueprintAsModified(Blueprint);
	}
	Blueprint->MarkPackageDirty();
}

bool UAnimGraphNode_DTHShaftGuide::Recalibrate()
{
	if (!CanEditCalibration())
	{
		DTHInteractEditor::Notify(LOCTEXT("InPlay", "Stop Play before recalibrating the shaft."));
		return false;
	}
	USkeletalMesh* Mesh = FindCalibrationMesh();
	if (!Mesh)
	{
		const bool bGenerated = HasValidBlueprint() && IsGeneratedGuide(GetAnimBlueprint());
		DTHInteractEditor::Notify(bGenerated
			? LOCTEXT("NoGuideMesh", "The skeletal mesh of this shaft guide was renamed, moved or deleted. Nothing was measured.")
			: LOCTEXT("NoPreviewMesh", "This anim blueprint has no preview mesh to measure the shaft on."));
		return false;
	}
	const float Measured = UDTHInteractEditorLibrary::MeasureShaftCircumference(Mesh);
	if (Measured <= 0.f)
	{
		DTHInteractEditor::Notify(FText::Format(LOCTEXT("NotMeasurable", "No Dicktator shaft could be measured on {0}. The old value is kept."), FText::FromString(Mesh->GetName())));
		return false;
	}
	FDTHShaftCalibration Next = ReadCalibration(this);
	const float Before = Next.MeasuredCircumference;
	Next.MeasuredCircumference = Measured;
	SetCalibration(Next, LOCTEXT("RecalibrateTransaction", "Recalibrate Shaft"));

	FText Message = Before > 0.f
		? FText::Format(LOCTEXT("Remeasured", "Shaft circumference of {0}: {1} (was {2})."), FText::FromString(Mesh->GetName()), Centimetres(Measured), Centimetres(Before))
		: FText::Format(LOCTEXT("FirstMeasured", "Shaft circumference of {0}: {1}."), FText::FromString(Mesh->GetName()), Centimetres(Measured));
	if (Next.IsOverridden())
	{
		Message = FText::Format(LOCTEXT("StillOverridden", "{0} The override of {1} stays in use."), Message, Centimetres(Next.OverrideCircumference));
	}
	DTHInteractEditor::Notify(Message);
	return true;
}

float UDTHInteractEditorLibrary::RecalibrateShaftGuide(UAnimBlueprint* Blueprint)
{
	UAnimGraphNode_DTHShaftGuide* Node = DTHInteractEditor::FindGuideNode(Blueprint);
	return Node && Node->Recalibrate() ? Node->Node.Calibration.MeasuredCircumference : 0.f;
}

FDTHShaftCalibration UDTHInteractEditorLibrary::GetShaftCalibration(UAnimBlueprint* Blueprint)
{
	const UAnimGraphNode_DTHShaftGuide* Node = DTHInteractEditor::FindGuideNode(Blueprint);
	return Node ? ReadCalibration(Node) : FDTHShaftCalibration();
}

bool UDTHInteractEditorLibrary::SetShaftCircumferenceOverride(UAnimBlueprint* Blueprint, float Circumference)
{
	UAnimGraphNode_DTHShaftGuide* Node = DTHInteractEditor::FindGuideNode(Blueprint);
	if (!Node || !CanEditCalibration()) return false;
	FDTHShaftCalibration Next = ReadCalibration(Node);
	Next.bUseOverride = Circumference > 0.f;
	if (Next.bUseOverride) Next.OverrideCircumference = Circumference;
	Node->SetCalibration(Next, LOCTEXT("SetOverride", "Set Shaft Circumference Override"));
	return true;
}

#undef LOCTEXT_NAMESPACE
