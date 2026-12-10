//! `/customers/*`: the company's customers. Writes need `sales.create`;
//! reads `sales.create` or `sales.cancel`.

use axum::extract::State;
use axum::http::StatusCode;
use platform::http::{AppError, Json, Path, ProblemDetails, Query};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::app::customer_views::{Customer, CustomerPage};
use crate::app::customers::{self, CustomerEdit, CustomerQuery, NewCustomer};
use crate::app::{CreateProof, ReadProof, SalesDeps};

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCustomerRequest {
    /// 1..120 characters.
    pub name: String,
    /// Brazilian: area code + number, with or without +55, punctuation
    /// ignored; stored as digits. Blank = none.
    pub phone: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateCustomerRequest {
    /// Absent = unchanged.
    pub name: Option<String>,
    /// Absent = unchanged; blank = remove the phone.
    pub phone: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CustomerListQuery {
    /// Name (case- and accent-insensitive) or phone digits.
    pub search: Option<String>,
    /// `true` lists only archived customers; default `false` (only active).
    #[serde(default)]
    pub archived: bool,
    pub cursor: Option<String>,
}

/// Customers by name, 30 per page.
#[utoipa::path(get, path = "/customers", tag = "sales", params(CustomerListQuery),
    responses(
        (status = 200, body = CustomerPage),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 422, body = ProblemDetails)))]
pub async fn list_customers(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Query(query): Query<CustomerListQuery>,
) -> Result<Json<CustomerPage>, AppError> {
    let query = CustomerQuery {
        search: query.search.as_deref(),
        archived: query.archived,
        cursor: query.cursor.as_deref(),
    };
    Ok(Json(customers::list_customers(&deps, &proof, query).await?))
}

#[utoipa::path(post, path = "/customers", tag = "sales", request_body = CreateCustomerRequest,
    responses(
        (status = 201, body = Customer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 409, body = ProblemDetails, description = "Another customer has this phone"),
        (status = 422, body = ProblemDetails)))]
pub async fn create_customer(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Json(body): Json<CreateCustomerRequest>,
) -> Result<(StatusCode, Json<Customer>), AppError> {
    let input = NewCustomer {
        name: &body.name,
        phone: body.phone.as_deref(),
    };
    let customer = customers::create_customer(&deps, &proof, input).await?;
    Ok((StatusCode::CREATED, Json(customer)))
}

#[utoipa::path(get, path = "/customers/{id}", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Customer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Needs sales.create or sales.cancel"),
        (status = 404, body = ProblemDetails)))]
pub async fn show_customer(
    proof: ReadProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Customer>, AppError> {
    Ok(Json(customers::show_customer(&deps, &proof, id).await?))
}

#[utoipa::path(patch, path = "/customers/{id}", tag = "sales", params(("id" = Uuid, Path)),
    request_body = UpdateCustomerRequest,
    responses(
        (status = 200, body = Customer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails),
        (status = 409, body = ProblemDetails, description = "Another customer has this phone"),
        (status = 422, body = ProblemDetails)))]
pub async fn update_customer(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateCustomerRequest>,
) -> Result<Json<Customer>, AppError> {
    let input = CustomerEdit {
        name: body.name.as_deref(),
        phone: body.phone.as_deref(),
    };
    Ok(Json(
        customers::update_customer(&deps, &proof, id, input).await?,
    ))
}

/// Archived customers can't be named on new sales; their sales stay.
#[utoipa::path(post, path = "/customers/{id}/archive", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Customer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails)))]
pub async fn archive_customer(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Customer>, AppError> {
    Ok(Json(
        customers::set_customer_archived(&deps, &proof, id, true).await?,
    ))
}

#[utoipa::path(post, path = "/customers/{id}/unarchive", tag = "sales", params(("id" = Uuid, Path)),
    responses(
        (status = 200, body = Customer),
        (status = 401, body = ProblemDetails),
        (status = 403, body = ProblemDetails, description = "Missing sales.create"),
        (status = 404, body = ProblemDetails)))]
pub async fn unarchive_customer(
    proof: CreateProof,
    State(deps): State<SalesDeps>,
    Path(id): Path<Uuid>,
) -> Result<Json<Customer>, AppError> {
    Ok(Json(
        customers::set_customer_archived(&deps, &proof, id, false).await?,
    ))
}
