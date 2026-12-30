#include "DTHInteract.h"
#include "DTHInteractCore.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractContactTest, "DTHInteract.Contact", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractContactTest::RunTest(const FString&)
{
	using namespace DTHInteract;
	const FContactSettings S;
	const FVec O(0, 0, 0), A(0, 0, 1);
	TestEqual(TEXT("inside opens fully"), EvaluateContact(O, A, FVec(0, 0, 5), S).Open, 1.0);
	TestEqual(TEXT("halfway in the approach"), EvaluateContact(O, A, FVec(0, 0, -4), S).Open, 0.5);
	TestFalse(TEXT("beside the axis"), EvaluateContact(O, A, FVec(11, 0, 5), S).bInContact);
	TestFalse(TEXT("too far"), EvaluateContact(O, A, FVec(0, 0, 50), S).bInContact);
	TestEqual(TEXT("half circumference"), ScaleByCircumference(1.0, S.FullOpenCircumference / 2, S), 0.5);
	TestEqual(TEXT("unknown circumference"), ScaleByCircumference(0.7, 0.0, S), 0.7);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractCircumferenceTest, "DTHInteract.Circumference", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractCircumferenceTest::RunTest(const FString&)
{
	using namespace DTHInteract;
	// An elliptic tube along X, off centre, with a narrower tube inside it.
	std::vector<FTri> Tube;
	double Expected = 0;
	const int Sides = 64;
	const auto Ring = [Sides](int I, double X, double Scale)
	{
		const double T = 2 * 3.14159265358979 * I / Sides;
		return FVec(X, 0.5 + 3.0 * Scale * std::cos(T), 2.5 * Scale * std::sin(T));
	};
	for (int I = 0; I < Sides; ++I)
	{
		Expected += Length(Ring(I + 1, 0, 1) - Ring(I, 0, 1));
		for (const double Scale : {1.0, 0.3})
		{
			Tube.push_back({Ring(I, 0, Scale), Ring(I + 1, 0, Scale), Ring(I, 10, Scale)});
			Tube.push_back({Ring(I + 1, 0, Scale), Ring(I + 1, 10, Scale), Ring(I, 10, Scale)});
		}
	}
	TestTrue(TEXT("tape around the outer wall"), std::abs(SectionCircumference(Tube, FVec(4, 0, 0), FVec(1, 0, 0), 10) - Expected) < 1e-6);
	TestEqual(TEXT("no section past the end"), SectionCircumference(Tube, FVec(12, 0, 0), FVec(1, 0, 0), 10), 0.0);

	FDTHShaftCalibration C;
	C.MeasuredCircumference = 18.f;
	C.OverrideCircumference = 15.f;
	TestEqual(TEXT("measured while the override is off"), C.Effective(), 18.f);
	C.bUseOverride = true;
	TestEqual(TEXT("overridden"), C.Effective(), 15.f);
	C.OverrideCircumference = 0.f;
	TestEqual(TEXT("an empty override is none"), C.Effective(), 18.f);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractGuideNameTest, "DTHInteract.GuideName", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractGuideNameTest::RunTest(const FString&)
{
	// The runtime, the editor and the cook all find a guide by this name, from
	// the mesh alone. It must not depend on how the path is spelled.
	const FString Name = DTHInteract::GuidePackageName(TEXT("Matt G9"), TEXT("/Game/Characters/Matt/Matt G9.Matt G9"));
	TestTrue(TEXT("lives in the guide folder"), Name.StartsWith(FString(DTHInteract::GuideFolder) + TEXT("/ABP_DTH_Guide_Matt_G9_")));
	TestEqual(TEXT("ignores the case of the path"), DTHInteract::GuidePackageName(TEXT("Matt G9"), TEXT("/game/characters/matt/MATT G9.matt g9")), Name);
	TestNotEqual(TEXT("differs per folder"), DTHInteract::GuidePackageName(TEXT("Matt G9"), TEXT("/Game/Other/Matt G9.Matt G9")), Name);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractGuideTest, "DTHInteract.Guide", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractGuideTest::RunTest(const FString&)
{
	using namespace DTHInteract;
	const FGuideSettings S;
	std::vector<FVec> P;
	for (int I = 0; I < 10; ++I) P.push_back(FVec(I * 2.3, 0, 0));
	P.push_back(FVec(9 * 2.3 + 7.9, 0, 0));
	const FVec O(16, 5, 0), A = Normalize(FVec(1, 0.4, 0));

	TestEqual(TEXT("engages"), GuideWeight(P, O, A, S), 1.0);
	TestEqual(TEXT("ignores a far opening"), GuideWeight(P, FVec(60, 0, 0), A, S), 0.0);
	TestEqual(TEXT("ignores an opening behind"), GuideWeight(P, FVec(-10, 0, 0), A, S), 0.0);

	const std::vector<FVec> F = SolveChain(P, O, A, 1.0, S);
	TestEqual(TEXT("base stays"), Length(F[0] - P[0]), 0.0);
	for (size_t I = 1; I < F.size(); ++I)
	{
		TestTrue(TEXT("segment length stays"), std::abs(Length(F[I] - F[I - 1]) - Length(P[I] - P[I - 1])) < 1e-6);
		if (I + 1 < F.size())
		{
			const double Cos = Dot(Normalize(F[I] - F[I - 1]), Normalize(F[I + 1] - F[I]));
			TestTrue(TEXT("bend below 25 degrees"), Cos > std::cos(25.0 * 3.14159265 / 180.0));
		}
	}
	const FVec D = F.back() - O;
	const double Depth = Dot(D, A);
	TestTrue(TEXT("tip inside"), Depth > 5.0);
	TestTrue(TEXT("tip on the axis"), Length(D - A * Depth) < 0.1);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractChoiceTest, "DTHInteract.Choice", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractChoiceTest::RunTest(const FString&)
{
	using namespace DTHInteract;
	const FChoiceSettings S;
	// The layout of one Golden Palace mesh, relative to the vaginal opening.
	const FVec V(0, 0, 0), VA(0, 0, 1);
	const FVec A(0, -4.64, 1.65), AA = Normalize(FVec(0, 1, 1));
	const auto PrefersAnal = [&](const FVec& Through, const FVec& Dir)
	{
		const FVec D = Normalize(Dir), Base = Through - D * 15.0, Tip = Base + D * 28.0;
		return OpeningCost(Base, Tip, A, AA, S) < OpeningCost(Base, Tip, V, VA, S);
	};
	TestFalse(TEXT("aimed at the vaginal opening"), PrefersAnal(V, VA));
	TestTrue(TEXT("aimed at the anal opening"), PrefersAnal(A, AA));
	TestFalse(TEXT("vaginal, 4 cm off toward the other"), PrefersAnal(FVec(0, -4, 0), VA));
	TestTrue(TEXT("anal, 3 cm off"), PrefersAnal(A + FVec(3, 0, 0), AA));
	TestTrue(TEXT("in reach"), InChoiceReach(FVec(0, 0, -30), FVec(0, 0, -2), V));
	TestFalse(TEXT("out of reach"), InChoiceReach(FVec(0, 0, -40), FVec(0, 0, -12), V));

	double Pending = 0;
	TestTrue(TEXT("free choice out of reach"), ShouldSwitchOpening(5, 4, false, 0.1, Pending, S));
	TestFalse(TEXT("small gain holds"), ShouldSwitchOpening(5, 4, true, 1.0, Pending, S));
	TestFalse(TEXT("waits"), ShouldSwitchOpening(10, 2, true, 0.3, Pending, S));
	TestFalse(TEXT("interrupted"), ShouldSwitchOpening(2, 10, true, 0.3, Pending, S));
	TestFalse(TEXT("waits again"), ShouldSwitchOpening(10, 2, true, 0.3, Pending, S));
	TestTrue(TEXT("changes over"), ShouldSwitchOpening(10, 2, true, 0.3, Pending, S));
	return true;
}

#endif
