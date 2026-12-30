pragma circom 2.1.6;
include "note.circom";
// Cashes out a note. Needs the deposit's owner secret, which an Allowance holder never has.
// signed = 1: the note carries the operator's signature and stays hidden (Cx = Cy = 0).
// signed = 0: the note was recorded onchain, so its commitment is opened in public instead.
template Exit() {
    signal input domain, Ax, Ay, nullifier, bal, did, ownerHash, to, signed, Cx, Cy;
    signal input owner, nk, r, R8x, R8y, S;
    signed * (signed - 1) === 0;
    component note = OwnedNote();
    note.signed <== signed; note.domain <== domain; note.Ax <== Ax; note.Ay <== Ay; note.nullifier <== nullifier;
    note.bal <== bal; note.did <== did; note.nk <== nk; note.r <== r;
    note.R8x <== R8x; note.R8y <== R8y; note.S <== S;
    (1 - signed) * note.x === Cx;
    (1 - signed) * note.y === Cy;
    component o = Poseidon(1);
    o.inputs[0] <== owner;
    o.out === ownerHash;
    signal bound <== to * to;             // binds the proof to the payout address
}
component main {public [domain, Ax, Ay, nullifier, bal, did, ownerHash, to, signed, Cx, Cy]} = Exit();
