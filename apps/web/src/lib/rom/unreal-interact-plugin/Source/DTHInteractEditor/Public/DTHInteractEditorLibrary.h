#pragma once

#include "AssetRegistry/AssetData.h"
#include "CoreMinimal.h"
#include "DTHInteract.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "DTHInteractEditorLibrary.generated.h"

class UAnimBlueprint;
class USkeletalMesh;

UCLASS()
class UDTHInteractEditorLibrary : public UBlueprintFunctionLibrary
{
	GENERATED_BODY()

public:
	// Measures the shaft circumference and builds the guide anim blueprint for a
	// Dicktator mesh. A rebuild keeps an override. Returns the guide class,
	// or null when it failed.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static UClass* PrepareShaftGuide(USkeletalMesh* Mesh, bool bRebuild = false);

	// Median shaft circumference of the mesh in its reference pose, in cm.
	// 0 when unknown.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static float MeasureShaftCircumference(USkeletalMesh* Mesh);

	// Measures the shaft again for the DTH Shaft Guide node of an anim
	// blueprint and keeps an override. The same as Recalibrate in the node's
	// Details panel. Returns the new circumference, or 0 when it failed.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static float RecalibrateShaftGuide(UAnimBlueprint* Blueprint);

	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static FDTHShaftCalibration GetShaftCalibration(UAnimBlueprint* Blueprint);

	// Overrides the measured circumference, in cm. 0 goes back to the
	// measured one.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static bool SetShaftCircumferenceOverride(UAnimBlueprint* Blueprint, float Circumference);

	// The generated guides no skeletal mesh of the project maps to any more:
	// their mesh was renamed, moved or deleted. Empty while the asset
	// registry is still reading the project.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static TArray<FAssetData> FindOrphanedShaftGuides();

	// Opens the editor's delete dialog on those guides. It lists them and
	// deletes nothing until it is confirmed there. Returns how many were
	// deleted. Also in the level editor under Tools.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static int32 CleanUpShaftGuides();
};
