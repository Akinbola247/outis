pragma circom 2.1.6;
include "circomlib/circuits/eddsaposeidon.circom";
include "circomlib/circuits/escalarmulfix.circom";
include "circomlib/circuits/babyjub.circom";
include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "generators.circom";

// out = s * P, with s range-checked to n bits.
template FixedMul(n, PX, PY) {
    signal input s;
    signal output out[2];
    component bits = Num2Bits(n);
    bits.in <== s;
    component mul = EscalarMulFix(n, [PX, PY]);
    for (var i = 0; i < n; i++) mul.e[i] <== bits.out[i];
    out[0] <== mul.out[0];
    out[1] <== mul.out[1];
}

// A note hides a balance: C = bal*G + did*L + nk*K + r*H.
// bal and did are 64-bit; nk and r are 250-bit (below the subgroup order, so nk is unique).
template Note() {
    signal input bal, did, nk, r;
    signal output x, y;
    component g = FixedMul(64, GEN_G(0), GEN_G(1));
    component l = FixedMul(64, GEN_L(0), GEN_L(1));
    component k = FixedMul(250, GEN_K(0), GEN_K(1));
    component h = FixedMul(250, GEN_H(0), GEN_H(1));
    g.s <== bal; l.s <== did; k.s <== nk; h.s <== r;
    component a = BabyAdd();
    a.x1 <== g.out[0]; a.y1 <== g.out[1]; a.x2 <== l.out[0]; a.y2 <== l.out[1];
    component b = BabyAdd();
    b.x1 <== a.xout; b.y1 <== a.yout; b.x2 <== k.out[0]; b.y2 <== k.out[1];
    component c = BabyAdd();
    c.x1 <== b.xout; c.y1 <== b.yout; c.x2 <== h.out[0]; c.y2 <== h.out[1];
    x <== c.xout; y <== c.yout;
}

// Opens a note, checks the operator's signature over it when `signed` is 1, and reveals its nullifier.
// The signature covers `domain`, so a note only exists on one chain and one contract.
template OwnedNote() {
    signal input signed, domain, Ax, Ay, nullifier;
    signal input bal, did, nk, r, R8x, R8y, S;
    signal output x, y;
    component note = Note();
    note.bal <== bal; note.did <== did; note.nk <== nk; note.r <== r;
    x <== note.x; y <== note.y;
    component m = Poseidon(3);
    m.inputs[0] <== domain; m.inputs[1] <== x; m.inputs[2] <== y;
    component sig = EdDSAPoseidonVerifier();
    sig.enabled <== signed;
    sig.Ax <== Ax; sig.Ay <== Ay; sig.R8x <== R8x; sig.R8y <== R8y; sig.S <== S; sig.M <== m.out;
    component n = Poseidon(1);
    n.inputs[0] <== nk;
    n.out === nullifier;
}
