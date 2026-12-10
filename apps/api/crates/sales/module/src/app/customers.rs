//! Customers: company-wide (not per store), archived never deleted. One per
//! phone (unique index, 0020): a taken phone is a 409 naming it.

use catalog_domain::SearchText;
use platform::cursor;
use sales_domain::{CustomerName, Phone};
use uuid::Uuid;

use super::customer_views::{Customer, CustomerPage};
use super::error::{Sales, SalesError};
use super::{CreateProof, PAGE_SIZE, ReadProof, SalesDeps, begin};
use crate::infra::customers::{self, CustomerChange, CustomerFilter, CustomerRow};

pub(crate) struct NewCustomer<'a> {
    pub name: &'a str,
    pub phone: Option<&'a str>,
}

pub(crate) async fn create_customer(
    deps: &SalesDeps,
    proof: &CreateProof,
    input: NewCustomer<'_>,
) -> Sales<Customer> {
    let name = CustomerName::parse(input.name)?;
    let phone = Phone::parse_optional(input.phone)?;
    let phone = phone.as_ref().map(Phone::as_str);
    let mut tx = begin(deps, proof.context()).await?;
    let id = Uuid::now_v7();
    let tenant = proof.context().tenant_id();
    customers::insert(tx.conn(), tenant, id, (name.as_str(), phone))
        .await
        .map_err(|error| SalesError::phone_taken(error, phone))?;
    let customer = load_customer(&mut tx, id).await?;
    tx.commit().await?;
    Ok(customer)
}

/// `name`/`phone` absent: unchanged; a blank `phone` removes it.
pub(crate) struct CustomerEdit<'a> {
    pub name: Option<&'a str>,
    pub phone: Option<&'a str>,
}

pub(crate) async fn update_customer(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
    input: CustomerEdit<'_>,
) -> Sales<Customer> {
    let name = input.name.map(CustomerName::parse).transpose()?;
    let phone = input
        .phone
        .map(|raw| Phone::parse_optional(Some(raw)))
        .transpose()?;
    let change = CustomerChange {
        name: name.as_ref().map(CustomerName::as_str),
        phone: phone
            .as_ref()
            .map(|phone| phone.as_ref().map(Phone::as_str)),
    };
    let mut tx = begin(deps, proof.context()).await?;
    let found = customers::update(tx.conn(), id, &change)
        .await
        .map_err(|error| SalesError::phone_taken(error, change.phone.flatten()))?;
    if !found {
        return Err(SalesError::not_found("customer", id));
    }
    let customer = load_customer(&mut tx, id).await?;
    tx.commit().await?;
    Ok(customer)
}

pub(crate) async fn set_customer_archived(
    deps: &SalesDeps,
    proof: &CreateProof,
    id: Uuid,
    archived: bool,
) -> Sales<Customer> {
    let mut tx = begin(deps, proof.context()).await?;
    if !customers::set_archived(tx.conn(), id, archived).await? {
        return Err(SalesError::not_found("customer", id));
    }
    let customer = load_customer(&mut tx, id).await?;
    tx.commit().await?;
    Ok(customer)
}

pub(crate) async fn show_customer(
    deps: &SalesDeps,
    proof: &ReadProof,
    id: Uuid,
) -> Sales<Customer> {
    let mut tx = begin(deps, proof.context()).await?;
    let customer = load_customer(&mut tx, id).await?;
    tx.commit().await?;
    Ok(customer)
}

pub(crate) async fn load_customer(tx: &mut platform::db::TenantTx, id: Uuid) -> Sales<Customer> {
    let row = customers::by_id(tx.conn(), id)
        .await?
        .ok_or_else(|| SalesError::not_found("customer", id))?;
    Ok(view(row))
}

pub(crate) struct CustomerQuery<'a> {
    pub search: Option<&'a str>,
    pub archived: bool,
    pub cursor: Option<&'a str>,
}

/// One page by name. `search` matches the name (case- and accent-insensitive)
/// or, when it is a phone fragment (digits and `()-.+ `, at least 2 digits),
/// the phone digits.
pub(crate) async fn list_customers(
    deps: &SalesDeps,
    proof: &ReadProof,
    query: CustomerQuery<'_>,
) -> Sales<CustomerPage> {
    let search =
        SearchText::parse_optional(query.search).map_err(|e| SalesError::Invalid(e.to_string()))?;
    let digits = search.as_ref().and_then(|s| phone_digits(s.as_str()));
    let filter = CustomerFilter {
        archived: query.archived,
        search: search.as_ref().map(SearchText::as_str),
        digits: digits.as_deref(),
        after: cursor::decode(query.cursor)?,
        limit: i64::try_from(PAGE_SIZE + 1).unwrap_or(i64::MAX),
    };
    let mut tx = begin(deps, proof.context()).await?;
    let rows = customers::list(tx.conn(), &filter).await?;
    tx.commit().await?;
    let (rows, next_cursor) = cursor::page(rows, PAGE_SIZE, |row| (row.name_key.clone(), row.id));
    let items = rows.into_iter().map(view).collect();
    Ok(CustomerPage { items, next_cursor })
}

/// The digits of a search that reads as a phone fragment.
fn phone_digits(search: &str) -> Option<String> {
    let phone_like = search
        .chars()
        .all(|c| c.is_ascii_digit() || " ()-.+".contains(c));
    let digits: String = search.chars().filter(char::is_ascii_digit).collect();
    (phone_like && digits.len() >= 2).then_some(digits)
}

fn view(row: CustomerRow) -> Customer {
    Customer {
        id: row.id,
        name: row.name,
        phone: row.phone,
        archived: row.archived,
        created_at: row.created_at,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_phone_fragments_search_the_phone() {
        assert_eq!(phone_digits("(84) 9987"), Some("849987".to_owned()));
        assert_eq!(phone_digits("9"), None);
        assert_eq!(phone_digits("Maria 84"), None);
    }
}
