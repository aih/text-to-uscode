/-!
# The text check, modelled and proved sound

A model of `check` in `src/core/check.ts` (and `checker/certcheck.py`) over
lists: the typed text is a list of code units, each text node of the XML is a
list of code units, a certificate gives each text node its input ranges, and
the tokens are ranges of the input. `check` tests rules 1 to 4:

1. as many text nodes as certificate entries;
2. each text node equal to the input over its ranges, concatenated, and each
   entry with at least one range;
3. the ranges, in order, non-empty, each starting at or after the previous one
   ends, and within the input;
4. every input position in a text range or a token range and not in both.

`check_sound`: when `check` passes, the text nodes concatenated are the input
with every position a token covers removed.

Outside the model: reading the XML into text nodes (xmldom in the editor,
expat in the Python checker), rule 0 (characters XML 1.0 allows), and the
TypeScript and Python code itself. Rule 4 is stated position by position; the
editor's sweep over the sorted ranges accepts only ranges that tile the input,
which satisfies it.

    lean proof/Check.lean
-/

variable {α : Type}

abbrev Range := Nat × Nat

def inRange (i : Nat) (r : Range) : Bool := r.1 ≤ i && i < r.2

/-- The positions a range covers, in order. -/
def cells (r : Range) : List Nat := List.range' r.1 (r.2 - r.1)

def slice (inp : List α) (r : Range) : List α := (inp.drop r.1).take (r.2 - r.1)

theorem take_drop_eq (inp : List α) : ∀ k s, s + k ≤ inp.length →
    (inp.drop s).take k = (List.range' s k).filterMap (fun i => inp[i]?)
  | 0, s, _ => by simp
  | k+1, s, h => by
    have hs : s < inp.length := by omega
    rw [List.range'_succ, List.filterMap_cons, List.drop_eq_getElem_cons hs, List.take_succ_cons,
      take_drop_eq inp k (s+1) (by omega)]
    simp [List.getElem?_eq_getElem hs]

/-- Ranges in order: each non-empty, each ending at or before the next begins, the last within `n`. -/
def ordered (n : Nat) : Nat → List Range → Bool
  | _, [] => true
  | prev, r :: rs => prev ≤ r.1 && r.1 < r.2 && r.2 ≤ n && ordered n r.2 rs

theorem slices_eq (inp : List α) : ∀ (rs : List Range) (prev : Nat), ordered inp.length prev rs = true →
    (rs.map (slice inp)).flatten = (rs.flatMap cells).filterMap (fun i => inp[i]?)
  | [], _, _ => by simp
  | r :: rs, prev, h => by
    simp only [ordered, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨⟨_, h1⟩, h2⟩, h3⟩ := h
    simp only [List.map_cons, List.flatten_cons, List.flatMap_cons, List.filterMap_append]
    rw [slices_eq inp rs r.2 h3, slice, cells, take_drop_eq inp _ _ (by omega)]

theorem ordered_bounds (n : Nat) : ∀ (rs : List Range) (prev : Nat), ordered n prev rs = true →
    ∀ x ∈ rs.flatMap cells, prev ≤ x ∧ x < n
  | [], _, _ => by simp
  | r :: rs, prev, h => by
    simp only [ordered, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨⟨h0, h1⟩, h2⟩, h3⟩ := h
    intro x hx
    simp only [List.flatMap_cons, List.mem_append, cells, List.mem_range'_1] at hx
    rcases hx with hx | hx
    · omega
    · have := ordered_bounds n rs r.2 h3 x hx; omega

theorem ordered_sorted (n : Nat) : ∀ (rs : List Range) (prev : Nat), ordered n prev rs = true →
    (rs.flatMap cells).Pairwise (· < ·)
  | [], _, _ => by simp
  | r :: rs, prev, h => by
    have hb := ordered_bounds n rs
    simp only [ordered, Bool.and_eq_true, decide_eq_true_eq] at h
    obtain ⟨⟨⟨h0, h1⟩, h2⟩, h3⟩ := h
    rw [List.flatMap_cons, List.pairwise_append]
    refine ⟨?_, ordered_sorted n rs r.2 h3, ?_⟩
    · simp only [cells]; exact List.pairwise_lt_range'
    · intro a ha b hb'
      simp only [cells, List.mem_range'_1] at ha
      have := hb r.2 h3 b hb'; omega

theorem eq_of_sorted : ∀ l1 l2 : List Nat, l1.Pairwise (· < ·) → l2.Pairwise (· < ·) →
    (∀ x, x ∈ l1 ↔ x ∈ l2) → l1 = l2
  | [], [], _, _, _ => rfl
  | [], b :: _, _, _, h => by simpa using (h b).2 (by simp)
  | a :: _, [], _, _, h => by simpa using (h a).1 (by simp)
  | a :: t1, b :: t2, p1, p2, h => by
    rw [List.pairwise_cons] at p1 p2
    have hab : a = b := by
      have ha := (h a).1 (by simp)
      have hb := (h b).2 (by simp)
      simp only [List.mem_cons] at ha hb
      rcases ha with ha | ha
      · exact ha
      rcases hb with hb | hb
      · exact hb.symm
      have := p2.1 a ha; have := p1.1 b hb; omega
    subst hab
    rw [eq_of_sorted t1 t2 p1.2 p2.2 (fun x => ?_)]
    constructor
    · intro hx
      have h1 := (h x).1 (by simp [hx])
      have := p1.1 x hx
      simp only [List.mem_cons] at h1; rcases h1 with h1 | h1
      · omega
      · exact h1
    · intro hx
      have h1 := (h x).2 (by simp [hx])
      have := p2.1 x hx
      simp only [List.mem_cons] at h1; rcases h1 with h1 | h1
      · omega
      · exact h1

theorem mem_cells_iff (x : Nat) : ∀ rs : List Range, x ∈ rs.flatMap cells ↔ rs.any (inRange x) = true
  | [] => by simp
  | r :: rs => by
    simp only [List.flatMap_cons, List.mem_append, cells, List.mem_range'_1, List.any_cons,
      Bool.or_eq_true, inRange, Bool.and_eq_true, decide_eq_true_eq, mem_cells_iff x rs]
    constructor
    · rintro (h | h)
      · left; omega
      · right; exact h
    · rintro (h | h)
      · left; omega
      · right; exact h

/-- The input with every position a token covers removed. -/
def keep (inp : List α) (tokens : List Range) : List α :=
  ((List.range inp.length).filter (fun i => !tokens.any (inRange i))).filterMap (fun i => inp[i]?)

/-- The text check (rules 1 to 4 of `src/core/check.ts`). -/
def check [DecidableEq α] (inp : List α) (nodes : List (List α)) (spans : List (List Range))
    (tokens : List Range) : Bool :=
  nodes.length == spans.length
  && (nodes.zip spans).all (fun (t, ps) => !ps.isEmpty && t == (ps.map (slice inp)).flatten)
  && ordered inp.length 0 spans.flatten
  && (List.range inp.length).all (fun i => spans.flatten.any (inRange i) != tokens.any (inRange i))

theorem nodes_eq [DecidableEq α] (inp : List α) : ∀ (nodes : List (List α)) (spans : List (List Range)),
    nodes.length = spans.length →
    (nodes.zip spans).all (fun (t, ps) => !ps.isEmpty && t == (ps.map (slice inp)).flatten) = true →
    nodes.flatten = (spans.flatten.map (slice inp)).flatten
  | [], [], _, _ => by simp
  | [], _ :: _, h, _ => by simp at h
  | _ :: _, [], h, _ => by simp at h
  | t :: ts, ps :: pss, hl, h => by
    simp only [List.zip_cons_cons, List.all_cons, Bool.and_eq_true, beq_iff_eq] at h
    simp only [List.length_cons, Nat.add_right_cancel_iff] at hl
    simp [nodes_eq inp ts pss hl h.2, h.1.2]

/-- If the check passes, the text nodes, concatenated, are the input with the tokens removed. -/
theorem check_sound [DecidableEq α] (inp : List α) (nodes : List (List α)) (spans : List (List Range))
    (tokens : List Range) (h : check inp nodes spans tokens = true) :
    nodes.flatten = keep inp tokens := by
  simp only [check, Bool.and_eq_true, beq_iff_eq] at h
  obtain ⟨⟨⟨hl, hz⟩, ho⟩, hc⟩ := h
  have hc : ∀ x, x < inp.length → (spans.flatten.any (inRange x) != tokens.any (inRange x)) = true :=
    fun x hx => List.all_eq_true.mp hc x (List.mem_range.mpr hx)
  rw [nodes_eq inp nodes spans hl hz, slices_eq inp _ 0 ho, keep]
  congr 1
  apply eq_of_sorted _ _ (ordered_sorted _ _ _ ho) ((List.pairwise_lt_range).filter _)
  intro x
  rw [List.mem_filter, List.mem_range, mem_cells_iff]
  have hb : spans.flatten.any (inRange x) = true → x < inp.length := fun hx =>
    (ordered_bounds _ _ _ ho x ((mem_cells_iff x _).2 hx)).2
  by_cases hxn : x < inp.length
  · have h1 := hc x hxn
    revert h1 hb
    generalize spans.flatten.any (inRange x) = b1
    generalize tokens.any (inRange x) = b2
    cases b1 <;> cases b2 <;> simp [hxn]
  · constructor
    · intro hx; exact absurd (hb hx) hxn
    · intro hx; exact absurd hx.1 hxn

/-! Two cases: `a\*b` typed, with the backslash a token, gives one text node `a*b`;
and a certificate that leaves a character out of every range fails. -/
example : check "a\\*b".toList ["a*b".toList] [[(0, 1), (2, 4)]] [(1, 2)] = true := by decide
example : check "ab".toList ["a".toList] [[(0, 1)]] [] = false := by decide

#print axioms check_sound
