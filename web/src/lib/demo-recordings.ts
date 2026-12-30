import { useQuery } from "@tanstack/react-query";
import { DEMO } from "./demo";

/** The questions the demo can answer for whoever is signed in, so it only suggests those. */
export function useRecordedQuestions(email: string | undefined) {
  return useQuery({
    queryKey: ["demo", "questions", email],
    queryFn: async () => (await import("@/demo/ask")).recordedQuestions(),
    enabled: DEMO && !!email,
  }).data;
}

/** False once it's known that the demo has no recorded reading of this call. */
export function useCanAnalyse(callId: number) {
  const { data } = useQuery({
    queryKey: ["demo", "calls"],
    queryFn: async () => Object.keys((await (await import("@/demo/recordings")).recordings()).calls).map(Number),
    enabled: DEMO,
  });
  return !DEMO || !data || data.includes(callId);
}
