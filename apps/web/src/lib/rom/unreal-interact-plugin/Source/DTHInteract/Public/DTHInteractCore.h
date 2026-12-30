// Contact response and shaft guidance of DTH Character Studio Interact.
// Plain C++ without engine types, so the same code serves the component, the
// anim node and the tests. All lengths are centimetres in one shared space.
#pragma once

#include <algorithm>
#include <cmath>
#include <vector>

namespace DTHInteract
{
	struct FVec
	{
		double X = 0, Y = 0, Z = 0;
		FVec() = default;
		FVec(double InX, double InY, double InZ) : X(InX), Y(InY), Z(InZ) {}
		FVec operator+(const FVec& O) const { return {X + O.X, Y + O.Y, Z + O.Z}; }
		FVec operator-(const FVec& O) const { return {X - O.X, Y - O.Y, Z - O.Z}; }
		FVec operator*(double S) const { return {X * S, Y * S, Z * S}; }
	};

	inline double Dot(const FVec& A, const FVec& B) { return A.X * B.X + A.Y * B.Y + A.Z * B.Z; }
	inline double Length(const FVec& A) { return std::sqrt(Dot(A, A)); }
	inline FVec Normalize(const FVec& A)
	{
		const double L = Length(A);
		return L > 1e-8 ? A * (1.0 / L) : FVec();
	}
	inline FVec Lerp(const FVec& A, const FVec& B, double T) { return A + (B - A) * T; }
	inline double Clamp(double V, double Lo, double Hi) { return V < Lo ? Lo : (V > Hi ? Hi : V); }
	inline double SmoothStep(double E0, double E1, double V)
	{
		if (E1 <= E0) return V < E0 ? 0.0 : 1.0;
		const double T = Clamp((V - E0) / (E1 - E0), 0.0, 1.0);
		return T * T * (3.0 - 2.0 * T);
	}
	inline double MoveToward(double Current, double Target, double MaxStep)
	{
		if (MaxStep <= 0) return Current;
		return Current + Clamp(Target - Current, -MaxStep, MaxStep);
	}

	struct FContactSettings
	{
		// A tip farther than this from the opening is not a pair. Chosen.
		double PairDistance = 40.0;
		// Outside the opening the morph rises across this distance. Chosen.
		double ApproachDistance = 8.0;
		// Full weight holds through the unguided tip swing measured on one
		// test pair in UE 5.8 (7.98 cm) and is gone at LateralLimit.
		double LateralFull = 8.0;
		double LateralLimit = 10.0;
		// Median shaft circumference measured on one Dicktator mesh in UE 5.8.
		double FullOpenCircumference = 19.24;
		// The same reference shaft for the anal opening.
		double AnalFullOpenCircumference = 19.24;
	};

	struct FContact
	{
		double Open = 0;
		double Depth = 0;
		double Lateral = 0;
		bool bInContact = false;
	};

	inline FContact EvaluateContact(const FVec& Opening, const FVec& Inward, const FVec& Tip, const FContactSettings& S)
	{
		FContact C;
		const FVec Axis = Normalize(Inward);
		if (Length(Axis) == 0) return C;
		const FVec Delta = Tip - Opening;
		C.Depth = Dot(Delta, Axis);
		C.Lateral = Length(Delta - Axis * C.Depth);
		if (Length(Delta) > S.PairDistance || C.Lateral > S.LateralLimit) return C;
		const double Align = 1.0 - SmoothStep(S.LateralFull, S.LateralLimit, C.Lateral);
		C.Open = C.Depth < 0 ? (1.0 - SmoothStep(0.0, S.ApproachDistance, -C.Depth)) * Align : Align;
		C.bInContact = true;
		return C;
	}

	// A thinner shaft opens less. An unknown circumference leaves the weight alone.
	inline double ScaleByCircumference(double Open, double Circumference, const FContactSettings& S)
	{
		if (Circumference <= 0 || S.FullOpenCircumference <= 0) return Open;
		return Open * Clamp(Circumference / S.FullOpenCircumference, 0.0, 1.0);
	}

	inline FVec Cross(const FVec& A, const FVec& B) { return {A.Y * B.Z - A.Z * B.Y, A.Z * B.X - A.X * B.Z, A.X * B.Y - A.Y * B.X}; }

	struct FTri
	{
		FVec A, B, C;
	};

	// Length of a tape around the cross-section of Triangles in the plane
	// through Origin across Axis: the perimeter of its convex hull. Points
	// farther than MaxRadius from Origin are left out. 0 without a section.
	inline double SectionCircumference(const std::vector<FTri>& Triangles, const FVec& Origin, const FVec& InAxis, double MaxRadius)
	{
		const FVec Axis = Normalize(InAxis);
		if (Length(Axis) == 0) return 0;
		const FVec U = Normalize(Cross(Axis, std::abs(Axis.Z) < 0.9 ? FVec(0, 0, 1) : FVec(1, 0, 0)));
		const FVec V = Cross(Axis, U);
		struct FPoint { double X, Y; };
		std::vector<FPoint> Points;
		for (const FTri& T : Triangles)
		{
			const FVec P[3] = {T.A - Origin, T.B - Origin, T.C - Origin};
			const double D[3] = {Dot(P[0], Axis), Dot(P[1], Axis), Dot(P[2], Axis)};
			for (int I = 0; I < 3; ++I)
			{
				const int J = (I + 1) % 3;
				if ((D[I] > 0) == (D[J] > 0)) continue;
				const FVec Hit = Lerp(P[I], P[J], D[I] / (D[I] - D[J]));
				const FPoint Q{Dot(Hit, U), Dot(Hit, V)};
				if (Q.X * Q.X + Q.Y * Q.Y <= MaxRadius * MaxRadius) Points.push_back(Q);
			}
		}
		if (Points.size() < 3) return 0;
		std::sort(Points.begin(), Points.end(), [](const FPoint& L, const FPoint& R) { return L.X < R.X || (L.X == R.X && L.Y < R.Y); });
		const auto Turn = [](const FPoint& O, const FPoint& A, const FPoint& B) { return (A.X - O.X) * (B.Y - O.Y) - (A.Y - O.Y) * (B.X - O.X); };
		std::vector<FPoint> Hull;
		for (int Side = 0; Side < 2; ++Side)
		{
			const size_t Floor = Hull.size();
			for (size_t I = 0; I < Points.size(); ++I)
			{
				const FPoint& Q = Points[Side == 0 ? I : Points.size() - 1 - I];
				while (Hull.size() >= Floor + 2 && Turn(Hull[Hull.size() - 2], Hull.back(), Q) <= 0) Hull.pop_back();
				Hull.push_back(Q);
			}
			Hull.pop_back();
		}
		if (Hull.size() < 3) return 0;
		double Sum = 0;
		for (size_t I = 0; I < Hull.size(); ++I)
		{
			const FPoint& A = Hull[I];
			const FPoint& B = Hull[(I + 1) % Hull.size()];
			Sum += std::sqrt((A.X - B.X) * (A.X - B.X) + (A.Y - B.Y) * (A.Y - B.Y));
		}
		return Sum;
	}

	struct FGuideSettings
	{
		// Guidance fades in while the tip closes this gap to the opening. Chosen.
		double EngageDistance = 6.0;
		// How far the animated shaft may pass beside the opening. Chosen above
		// the 8.4 cm measured on one test pair.
		double MissFull = 10.0;
		double MissLimit = 16.0;
		// Bezier handle length as a share of the base-to-opening distance, and
		// how much the curve keeps the animated start direction. Picked on
		// recorded frames of that pair: largest bend at one joint 15 degrees.
		double Handle = 0.4;
		double KeepStart = 0.5;
	};

	inline double ChainLength(const std::vector<FVec>& P)
	{
		double Sum = 0;
		for (size_t I = 1; I < P.size(); ++I) Sum += Length(P[I] - P[I - 1]);
		return Sum;
	}

	// How strongly the animated chain should be guided, 0..1.
	inline double GuideWeight(const std::vector<FVec>& P, const FVec& Opening, const FVec& Inward, const FGuideSettings& S)
	{
		if (P.size() < 2) return 0;
		const FVec Axis = Normalize(Inward);
		const double Total = ChainLength(P);
		const FVec ToOpening = Opening - P[0];
		const double Dist = Length(ToOpening);
		if (Total <= 1e-6 || Dist <= 1e-6 || Length(Axis) == 0) return 0;
		const FVec Dir = ToOpening * (1.0 / Dist);
		const FVec Shaft = Normalize(P.back() - P[0]);

		const double Reach = 1.0 - SmoothStep(Total, Total + S.EngageDistance, Dist);
		const double Along = Clamp(Dot(ToOpening, Shaft), 0.0, Total + S.EngageDistance);
		const double Miss = 1.0 - SmoothStep(S.MissFull, S.MissLimit, Length(Opening - (P[0] + Shaft * Along)));
		// The opening lies ahead of the shaft and faces it.
		const double Facing = SmoothStep(0.2, 0.5, Dot(Dir, Shaft)) * SmoothStep(0.0, 0.4, Dot(Dir, Axis));
		const double Outside = SmoothStep(0.0, 0.15 * Total, -Dot(P[0] - Opening, Axis));
		return Reach * Miss * Facing * Outside;
	}

	struct FChoiceSettings
	{
		// Cost of one degree between shaft and inward axis, in cm of miss.
		// The two openings of one Golden Palace mesh lie 4.9 cm and 45 degrees
		// apart. Picked on synthetic offsets around that geometry.
		double AngleCost = 0.2;
		// How much cheaper, and for how many seconds, the other opening has to
		// be before a shaft in reach changes over. Chosen.
		double SwitchMargin = 3.0;
		double SwitchDelay = 0.5;
	};

	// How badly the animated shaft from Base to Tip fits an opening. Lower is
	// better. The tip's distance from the axis is no measure: the axes cross,
	// so a tip deep in one opening can sit on the axis of the other.
	inline double OpeningCost(const FVec& Base, const FVec& Tip, const FVec& Opening, const FVec& Inward, const FChoiceSettings& S)
	{
		const FVec Shaft = Normalize(Tip - Base);
		const FVec Axis = Normalize(Inward);
		const FVec ToOpening = Opening - Base;
		if (Length(Shaft) == 0) return Length(Opening - Tip);
		const double Along = Clamp(Dot(ToOpening, Shaft), 0.0, Length(Tip - Base) + FGuideSettings().EngageDistance);
		const double Miss = Length(ToOpening - Shaft * Along);
		const double Degrees = std::acos(Clamp(Dot(Shaft, Axis), -1.0, 1.0)) * 180.0 / 3.14159265358979;
		return Miss + S.AngleCost * Degrees;
	}

	// Whether a shaft is close enough to an opening for the choice to hold.
	inline bool InChoiceReach(const FVec& Base, const FVec& Tip, const FVec& Opening)
	{
		return Length(Opening - Base) <= Length(Tip - Base) + FGuideSettings().EngageDistance;
	}

	// Keeps the chosen opening steady. True when it is time to change over.
	inline bool ShouldSwitchOpening(double CurrentCost, double OtherCost, bool bInReach, double DeltaSeconds, double& Pending, const FChoiceSettings& S)
	{
		if (!bInReach)
		{
			Pending = 0;
			return OtherCost < CurrentCost;
		}
		if (OtherCost + S.SwitchMargin >= CurrentCost)
		{
			Pending = 0;
			return false;
		}
		Pending += DeltaSeconds;
		if (Pending < S.SwitchDelay) return false;
		Pending = 0;
		return true;
	}

	inline FVec Bezier(const FVec& A, const FVec& B, const FVec& C, const FVec& D, double T)
	{
		const FVec AB = Lerp(A, B, T), BC = Lerp(B, C, T), CD = Lerp(C, D, T);
		return Lerp(Lerp(AB, BC, T), Lerp(BC, CD, T), T);
	}

	// Lays the chain on a smooth curve from its base through the opening and
	// on along the inward axis. The base and every segment length stay. The
	// insertion depth is whatever length is left after the opening.
	inline std::vector<FVec> SolveChain(const std::vector<FVec>& P, const FVec& Opening, const FVec& Inward, double Weight, const FGuideSettings& S)
	{
		std::vector<FVec> Out = P;
		if (P.size() < 2 || Weight <= 0) return Out;
		const FVec Axis = Normalize(Inward);
		const double Total = ChainLength(P);
		const FVec Base = P[0];
		const double Dist = Length(Opening - Base);
		if (Total <= 1e-6 || Dist <= 1e-6 || Length(Axis) == 0) return Out;

		const FVec Dir = (Opening - Base) * (1.0 / Dist);
		FVec Start = Normalize(Lerp(Dir, Normalize(P[1] - P[0]), S.KeepStart));
		if (Length(Start) == 0) Start = Dir;
		const double Slack = Clamp((Total - Dist) / (0.3 * Total), 0.0, 1.0);
		const double H = S.Handle * Dist * (0.3 + 0.7 * Slack);

		const int Steps = 32;
		std::vector<FVec> Path;
		Path.reserve(Steps + 2);
		for (int I = 0; I <= Steps; ++I)
			Path.push_back(Bezier(Base, Base + Start * H, Opening - Axis * H, Opening, double(I) / Steps));
		Path.push_back(Opening + Axis * (Total * 2.0 + Dist));

		FVec Cur = Base;
		size_t J = 0;
		for (size_t I = 1; I < P.size(); ++I)
		{
			const double Seg = Length(P[I] - P[I - 1]);
			const FVec Animated = Normalize(P[I] - P[I - 1]);
			if (Seg <= 1e-8)
			{
				Out[I] = Out[I - 1];
				continue;
			}
			while (J + 2 < Path.size() && Length(Path[J + 1] - Cur) < Seg) ++J;
			const FVec E = Path[J + 1] - Path[J];
			const FVec F = Path[J] - Cur;
			const double A = Dot(E, E), B = 2 * Dot(F, E), C = Dot(F, F) - Seg * Seg;
			const double T = A > 1e-12 ? Clamp((-B + std::sqrt(std::max(0.0, B * B - 4 * A * C))) / (2 * A), 0.0, 1.0) : 1.0;
			const FVec Next = Path[J] + E * T;
			FVec Solved = Normalize(Next - Cur);
			if (Length(Solved) == 0) Solved = Animated;
			Cur = Cur + Solved * Seg;
			FVec Blended = Weight >= 1 ? Solved : Normalize(Lerp(Animated, Solved, Weight));
			if (Length(Blended) == 0) Blended = Animated;
			Out[I] = Out[I - 1] + Blended * Seg;
		}
		return Out;
	}
}
