using UnrealBuildTool;

public class DTHInteractEditor : ModuleRules
{
	public DTHInteractEditor(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivateDependencyModuleNames.AddRange(new[]
		{
			"Core", "CoreUObject", "Engine", "AnimationCore", "DeveloperSettings",
			"DTHInteract", "AnimGraph", "BlueprintGraph", "UnrealEd", "AssetRegistry",
			"Slate", "SlateCore", "InputCore", "ToolMenus", "PropertyEditor"
		});
	}
}
