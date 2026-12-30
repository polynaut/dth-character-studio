using UnrealBuildTool;

public class DTHInteract : ModuleRules
{
	public DTHInteract(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "AnimationCore", "DeveloperSettings" });
	}
}
