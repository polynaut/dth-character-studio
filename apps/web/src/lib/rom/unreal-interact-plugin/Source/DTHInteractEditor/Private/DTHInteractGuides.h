#pragma once

#include "AssetRegistry/AssetData.h"
#include "CoreMinimal.h"

namespace DTHInteractEditor
{
	// Sorts the assets of the guide folder into the guides a skeletal mesh of
	// the project still maps to and the ones none does: their mesh was
	// renamed, moved or deleted. With no mesh at all every guide counts as
	// live. Assets that are not generated guides land in neither list.
	void SplitGuides(const TArray<FAssetData>& Guides, const TArray<FAssetData>& Meshes, TArray<FAssetData>& OutLive, TArray<FAssetData>& OutOrphaned);
}
