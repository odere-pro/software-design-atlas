# Read a case study for faults

For an agent that did not write the page. It reads and reports, and edits nothing. Read the page once from top to bottom:
`node scripts/kb.mjs get <id> --diagrams`. Judge five things as an engineer who must build the system.

- **Accuracy.** Do each sum again. Follow each number to each block that uses it. Follow each request through interface, entities and dives. For
  each mechanism ask what happens on a retry, a crash between two steps, a lost node and two calls at once.
- **Examples.** The worked example, the good and bad items and the use cases are concrete and follow from this design. They are invented on purpose.
- **Diagram.** Each figure answers its caption and agrees with the prose. The size of the board alone is not a fault.
- **Tech.** Each part in `build` has a current service, an open alternative and a size. Its limits carry the load.
- **English.** Each sentence is clear at the first read. A script counts the long ones.

**CRITICAL** a builder loses data, breaks a guarantee or follows a false product claim. **HIGH** two blocks contradict, a wrong sum changes a choice, a
mechanism fails its requirement, or a passage cannot be followed. **MEDIUM** vague, dated, or a missing condition or failure case. **LOW** wording. A
matter of taste, or a design that you would prefer, is not a finding.

Give at most 12 findings, the worst first: a key, the kind, the severity, the block, a quote copied exactly (8 to 40 words), the problem in two sentences with
both places or your sum, and a fix in 40 words. Apart from these, list at most five things that a builder must still decide. They are not faults.
