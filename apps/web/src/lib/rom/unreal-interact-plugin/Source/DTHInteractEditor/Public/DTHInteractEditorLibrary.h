#pragma once

#include "CoreMinimal.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "DTHInteractEditorLibrary.generated.h"

class USkeletalMesh;

UCLASS()
class UDTHInteractEditorLibrary : public UBlueprintFunctionLibrary
{
	GENERATED_BODY()

public:
	// Measures the shaft diameter and builds the guide anim blueprint for a
	// Dicktator mesh. Returns the guide class, or null when it failed.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static UClass* PrepareShaftGuide(USkeletalMesh* Mesh, bool bRebuild = false);

	// Median shaft diameter of the mesh in its reference pose, in cm. 0 when unknown.
	UFUNCTION(BlueprintCallable, Category = "DTH Interact")
	static float MeasureShaftDiameter(USkeletalMesh* Mesh);
};
