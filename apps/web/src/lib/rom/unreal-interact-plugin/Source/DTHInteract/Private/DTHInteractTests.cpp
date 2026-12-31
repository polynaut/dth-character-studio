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
	FContactSettings Anal = S;
	Anal.AnalFullOpenCircumference = S.FullOpenCircumference / 2;
	TestEqual(TEXT("anal uses its own circumference"), ScaleByCircumference(1.0, Anal.AnalFullOpenCircumference, Anal, true), 1.0);
	TestEqual(TEXT("vaginal ignores the anal circumference"), ScaleByCircumference(1.0, Anal.AnalFullOpenCircumference, Anal, false), 0.5);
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
	// Canal axis crossed against the approach, shaft still within the miss
	// tolerance. The playground clip measured Dot(Dir, Axis) about 0.13; this
	// chain's crossed axis is about 0.21. Vaginal keeps the earlier facing
	// check, so that pose stays well below full weight.
	const FVec CrossO(16, 4, 0), CrossA = Normalize(FVec(0.2, 0.1, 1));
	TestTrue(TEXT("vaginal still fades a crossed canal"), GuideWeight(P, CrossO, CrossA, S) < 0.6);
	TestEqual(TEXT("anal guides a crossed canal the shaft already passes"), GuideWeight(P, CrossO, CrossA, S, true), 1.0);
	TestEqual(TEXT("vaginal ignores an opening below the shaft"), GuideWeight(P, FVec(16, 0, -8), FVec(0, 0, 1), S), 0.0);
	TestEqual(TEXT("anal ignores an opening below the shaft"), GuideWeight(P, FVec(16, 0, -8), FVec(0, 0, 1), S, true), 0.0);
	TestEqual(TEXT("anal ignores a canal pointing back at the shaft"), GuideWeight(P, CrossO, FVec(-1, 0, 0), S, true), 0.0);
	// Playground animation 06, Play, guide off, 24 samples: Dot(Dir, Axis)
	// reached -0.185 and the base reached 3.71 cm behind the opening plane.
	// The earlier anal fades closed there and the shaft fell back to the
	// vaginal path. This pose is that deep end of the stroke.
	const FVec DeepO(20.21, 0, 0), DeepA = Normalize(FVec(-0.185, 0, 0.983));
	TestEqual(TEXT("anal holds the deep end of the measured stroke"), GuideWeight(P, DeepO, DeepA, S, true), 1.0);
	TestEqual(TEXT("vaginal still ignores that deep stroke"), GuideWeight(P, DeepO, DeepA, S), 0.0);

	const auto CheckSolve = [this](const std::vector<FVec>& Chain, const FVec& Opening, const FVec& Axis, double MaxBend, const TCHAR* Label)
	{
		const std::vector<FVec> F = SolveChain(Chain, Opening, Axis, 1.0, FGuideSettings());
		TestEqual(*FString::Printf(TEXT("%s base stays"), Label), Length(F[0] - Chain[0]), 0.0);
		for (size_t I = 1; I < F.size(); ++I)
		{
			TestTrue(*FString::Printf(TEXT("%s segment length stays"), Label), std::abs(Length(F[I] - F[I - 1]) - Length(Chain[I] - Chain[I - 1])) < 1e-6);
			if (I + 1 < F.size())
			{
				const double Cos = Dot(Normalize(F[I] - F[I - 1]), Normalize(F[I + 1] - F[I]));
				TestTrue(*FString::Printf(TEXT("%s bend within limit"), Label), Cos > std::cos(MaxBend * 3.14159265 / 180.0));
			}
		}
		const FVec D = F.back() - Opening;
		const double Depth = Dot(D, Axis);
		TestTrue(*FString::Printf(TEXT("%s tip inside"), Label), Depth > 5.0);
		TestTrue(*FString::Printf(TEXT("%s tip on the axis"), Label), Length(D - Axis * Depth) < 0.1);
	};
	CheckSolve(P, O, A, 25.0, TEXT("aligned"));
	// The same straight chain bends about 42 degrees at one joint on the
	// crossed pose. The aligned 25 degree limit does not apply here.
	CheckSolve(P, CrossO, CrossA, 45.0, TEXT("crossed anal"));
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FDTHInteractOpeningChoiceTest, "DTHInteract.OpeningChoice", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FDTHInteractOpeningChoiceTest::RunTest(const FString&)
{
	using namespace DTHInteract;
	TestEqual(TEXT("receiver wins"), int(ResolveTargetOpening(ETargetOpening::Vaginal, ETargetOpening::Anal, ETargetOpening::Anal)), int(ETargetOpening::Vaginal));
	TestEqual(TEXT("shaft wins over the project"), int(ResolveTargetOpening(ETargetOpening::ProjectDefault, ETargetOpening::Anal, ETargetOpening::Vaginal)), int(ETargetOpening::Anal));
	TestEqual(TEXT("project default"), int(ResolveTargetOpening(ETargetOpening::ProjectDefault, ETargetOpening::ProjectDefault, ETargetOpening::ProjectDefault)), int(ETargetOpening::Vaginal));
	TestEqual(TEXT("project anal"), int(ResolveTargetOpening(ETargetOpening::ProjectDefault, ETargetOpening::ProjectDefault, ETargetOpening::Anal)), int(ETargetOpening::Anal));

	TestEqual(TEXT("golden palace receives"), int(FigureRole(false, true, true, false)), int(EFigureRole::Opening));
	TestEqual(TEXT("dicktator is a shaft"), int(FigureRole(true, false, true, false)), int(EFigureRole::Shaft));
	TestEqual(TEXT("dicktator receives"), int(FigureRole(true, false, true, true)), int(EFigureRole::Opening));
	TestEqual(TEXT("dicktator receives without an opening"), int(FigureRole(true, false, false, true)), int(EFigureRole::None));
	TestEqual(TEXT("both grafts still receive"), int(FigureRole(true, true, true, false)), int(EFigureRole::Opening));
	return true;
}

#endif
