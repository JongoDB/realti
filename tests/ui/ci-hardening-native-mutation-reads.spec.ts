import { nativeMutationReadTests } from "./native-mutation-reads";

// Also pin action Flight rendering in the exact production hardening lane.
nativeMutationReadTests();
