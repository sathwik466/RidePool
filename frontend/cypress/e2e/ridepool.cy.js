describe("RidePool", () => {

  it("should open RidePool", () => {
    describe("RidePool Login", () => {
    
        it("should login with valid credentials", () => {
            describe("RidePool Login", () => {
                it("should login with valid credentials", () => {
                    describe("RidePool Login", () => {
                    
                        it("should login with valid credentials", () => {
                                                
                            cy.visit("http://localhost:5173");
                                                
                            cy.contains("Login").click();
                                                
                            cy.get("input[name='email']")
                              .type("thuppathurisathwik@gmail.com");
                                                
                            cy.get("input[name='password']")
                              .type("Sathwik@123");
                                                
                            cy.get("button[type='submit']").click();
                                                
                        });
                    
                    });
                });
            });
        });
    
    });
  });

});