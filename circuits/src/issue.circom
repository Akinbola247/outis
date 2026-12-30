pragma circom 2.1.6;
include "note.circom";
// The first note of a deposit holds exactly the amount deposited.
template Issue() {
    signal input bal, did, Nx, Ny;
    signal input nk, r;
    component note = Note();
    note.bal <== bal; note.did <== did; note.nk <== nk; note.r <== r;
    note.x === Nx; note.y === Ny;
}
component main {public [bal, did, Nx, Ny]} = Issue();
